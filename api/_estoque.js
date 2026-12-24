// Estoque (contagens e entradas de madeira) e o fechamento do mês. Dono e gerente.
// Os cálculos ficam em lib/estoque.js; aqui só gravar, ler e montar a resposta (o gerente recebe os números prontos,
// nunca a lista de lançamentos).
import { randomBytes } from "node:crypto";
import { erro, desembrulhar, lerTudo } from "./_dados.js";
import { lerCustos } from "./_lib.js";
import { montarCatalogo } from "../lib/catalogo.js";
import { itemDeEstoqueValido, nomeMadeira, panoramaDoEstoque, fechamentoDoMes, fechamentoDoPeriodo, TIPOS_REGISTRO, m3De } from "../lib/estoque.js";
import { hojeSP } from "../lib/datas.js";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;
const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

let nomesCache;
const nomesMateriais = () => (nomesCache ||= Object.fromEntries(montarCatalogo(lerCustos(), {}).materiais.map((m) => [m.id, m.nome])));

export async function lerRegistros(kv, k) {
  return Object.values((await kv.hgetall(k.estoque)) || {}).map(desembrulhar).filter(Boolean)
    .sort((a, b) => String(b.data).localeCompare(String(a.data)) || String(b.criadoEm).localeCompare(String(a.criadoEm)));
}

// Lista sem os itens (a lista pode ter centenas de linhas por contagem): só o resumo de cada registro
const resumo = (r) => {
  const porMadeira = {};
  for (const i of r.itens || []) porMadeira[i.madeira] = (porMadeira[i.madeira] || 0) + m3De(i.esp, i.larg, i.comp, i.pecas);
  return {
    id: r.id, tipo: r.tipo, data: r.data, fornecedor: r.fornecedor || "", obs: r.obs || "", por: r.por || "", criadoEm: r.criadoEm,
    excluido: Boolean(r.excluido), excluidoEm: r.excluidoEm || null, linhas: (r.itens || []).length,
    pecas: (r.itens || []).reduce((s, i) => s + i.pecas, 0),
    m3: Math.round(Object.values(porMadeira).reduce((s, v) => s + v, 0) * 10000) / 10000,
    madeiras: Object.entries(porMadeira).map(([madeira, m3]) => ({ madeira, m3: Math.round(m3 * 10000) / 10000 })),
  };
};

/** GET: panorama do período (padrão: mês corrente) e a lista de registros. */
export async function estoqueDoPeriodo(kv, k, { de, ate } = {}) {
  const hoje = hojeSP();
  const ini = DATA.test(String(de || "")) ? de : `${hoje.slice(0, 7)}-01`;
  const fim = DATA.test(String(ate || "")) ? ate : hoje;
  if (ini > fim) throw erro(400, "A data inicial é depois da final.");
  const [registros, { financeItems }] = await Promise.all([lerRegistros(kv, k), lerTudo(kv, k)]);
  return {
    panorama: panoramaDoEstoque(registros, financeItems, { de: ini, ate: fim, nomesMateriais: nomesMateriais() }),
    registros: registros.map(resumo),
  };
}

/** Um registro com os itens (para conferir uma contagem ou entrada). */
export async function lerRegistro(kv, k, id) {
  const r = desembrulhar(await kv.hget(k.estoque, String(id || "")));
  if (!r) throw erro(404, "Registro de estoque não encontrado.");
  return r;
}

/** POST { registro: { tipo, data, fornecedor?, obs?, itens, madeiras? } } */
export async function salvarRegistro(kv, k, d, quem) {
  if (!d || typeof d !== "object") throw erro(400, "Registro inválido.");
  if (!TIPOS_REGISTRO[d.tipo]) throw erro(400, "Tipo inválido: contagem ou entrada.");
  if (!DATA.test(String(d.data || ""))) throw erro(400, "Informe a data (dia/mês/ano).");
  if (d.data > hojeSP()) throw erro(400, "A data não pode ser no futuro.");
  if (!Array.isArray(d.itens) || (d.tipo === "entrada" && !d.itens.length)) throw erro(400, "Informe pelo menos um item.");
  if (d.itens.length > 3000) throw erro(400, "Itens demais (máximo 3000 linhas).");
  let itens;
  try { itens = d.itens.map(itemDeEstoqueValido); } catch (e) { throw erro(400, e.message); }
  // Contagem: as madeiras que ela traz, mesmo as zeradas (aba do Pinus vazia = Pinus zerado nesta data)
  const madeiras = d.tipo === "contagem"
    ? [...new Set([...(Array.isArray(d.madeiras) ? d.madeiras : []).slice(0, 60).map((m) => nomeMadeira(texto(m, 40))).filter(Boolean), ...itens.map((i) => i.madeira)])]
    : undefined;
  if (d.tipo === "contagem" && !madeiras.length) throw erro(400, "A contagem não tem nenhuma madeira.");
  const r = {
    id: `E${Date.now().toString(36)}${randomBytes(2).toString("hex")}`,
    tipo: d.tipo, data: d.data,
    fornecedor: d.tipo === "entrada" ? texto(d.fornecedor, 80).trim() : "",
    obs: texto(d.obs, 300).trim(),
    itens, ...(madeiras ? { madeiras } : {}),
    por: quem?.papel === "funcionario" ? `${quem.nome} (gerente)` : "dono",
    criadoEm: new Date().toISOString(),
  };
  await kv.hset(k.estoque, { [r.id]: r });
  return resumo(r);
}

/** DELETE ?id= : exclusão suave (lançou errado). O registro fica guardado, fora das contas. */
export async function excluirRegistro(kv, k, id, quem) {
  const r = await lerRegistro(kv, k, id);
  if (r.excluido) return resumo(r);
  const novo = { ...r, excluido: true, excluidoEm: new Date().toISOString(), excluidoPor: quem?.papel === "funcionario" ? `${quem.nome} (gerente)` : "dono" };
  await kv.hset(k.estoque, { [r.id]: novo });
  return resumo(novo);
}

/** GET ?mes=AAAA-MM ou ?de=&ate=: fechamento (m³ vendido por madeira e despesas conta por conta) do mês ou do período. */
export async function fechamento(kv, k, { mes, de, ate } = {}) {
  const { financeItems, configFinanceiro } = await lerTudo(kv, k);
  const extra = { impressao: configFinanceiro?.impressao || null, geradoEm: new Date().toISOString() };
  if (DATA.test(String(de || "")) && DATA.test(String(ate || ""))) {
    if (de > ate) throw erro(400, "A data inicial é depois da final.");
    return { ...fechamentoDoPeriodo(financeItems, de, ate, { nomesMateriais: nomesMateriais() }), ...extra };
  }
  const m = MES.test(String(mes || "")) ? mes : hojeSP().slice(0, 7);
  return { ...fechamentoDoMes(financeItems, m, { nomesMateriais: nomesMateriais() }), ...extra };
}
