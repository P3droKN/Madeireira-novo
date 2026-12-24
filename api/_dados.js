// Regras de leitura e gravação no KV. Recebe o cliente `kv` e as `chaves` como parâmetro
// para poder ser testado sem banco (ver tests/dados.test.js).

import { contaPorId, naturezaDaConta, PAGO_COM, mesclarConfigFinanceiro, juntarConfig, CONFIG_FINANCEIRO_PADRAO } from "../lib/planoContas.js";
import { converterLancamento, lancamentosDeAbertura, categoriaLegada, sugestaoDe } from "../lib/migracaoV2.js";
import { numeroOrcamento, normalizarTelefone, somarDias, ORIGENS, MOTIVOS_PERDA } from "../lib/orcamentos.js";
import { dataSP, hojeSP } from "../lib/datas.js";
import { catalogoDoServidor, custoDosItens } from "./_custos.js";
import { chaves } from "./_lib.js";
import { contasAReceber } from "../lib/receber.js";

const brl = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");

const CATEGORIAS = { venda: "income", custo: "expense", funcionario: "expense", despesa: "expense" };
const METODOS = ["dinheiro", "pix", "bradesco", "debito", "credito", "cheque"];
const CAMPOS_ACUMULADO = ["venda", "pix", "credito", "debito", "custo", "despesa", "func", "dinheiroCaixa"];
const MAX_COPIAS = 30;

export function erro(status, message) {
  return Object.assign(new Error(message), { status });
}

// Versões antigas às vezes gravavam o JSON como texto.
export function desembrulhar(valor) {
  if (typeof valor !== "string") return valor;
  try { return JSON.parse(valor); } catch { return valor; }
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,60}$/;
const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

// Devolve o lançamento só com os campos conhecidos, ou lança erro 400.
export function validarLancamento(item) {
  if (!item || typeof item !== "object") throw erro(400, "Lançamento inválido.");
  if (typeof item.id !== "string" || !ID.test(item.id)) throw erro(400, "Id inválido.");
  if (!(item.category in CATEGORIAS)) throw erro(400, `Categoria inválida: ${item.category}`);
  if (!METODOS.includes(item.method)) throw erro(400, `Forma de pagamento inválida: ${item.method}`);
  const value = Number(item.value);
  if (!Number.isFinite(value) || value <= 0) throw erro(400, "Valor deve ser maior que zero.");
  if (typeof item.date !== "string" || !DATA.test(item.date)) throw erro(400, "Data inválida.");

  const limpo = {
    id: item.id,
    category: item.category,
    type: CATEGORIAS[item.category],
    value: Math.round(value * 100) / 100,
    date: item.date,
    description: texto(item.description, 500),
    method: item.method,
  };
  if (item.method === "cheque") {
    limpo.checkNumber = texto(item.checkNumber, 40);
    limpo.checkIssuer = texto(item.checkIssuer, 120);
    limpo.checkDate = DATA.test(item.checkDate || "") ? item.checkDate : "";
  }
  // Venda feita pela calculadora: guarda o custo do que foi vendido (CMV) e os itens,
  // em vez de criar um lançamento de custo separado (que contava o custo em dobro).
  if (item.category === "venda" && item.cmv != null) {
    const cmv = Number(item.cmv);
    if (!Number.isFinite(cmv) || cmv < 0) throw erro(400, "CMV inválido.");
    limpo.cmv = Math.round(cmv * 100) / 100;
    limpo.origem = "calculadora";
    if (num(item.tabelaTotal) != null) limpo.tabelaTotal = num(item.tabelaTotal);
    if (num(item.variacao) != null) limpo.variacao = num(item.variacao);
    if (item.motivo) limpo.motivo = texto(item.motivo, 200);
    if (Array.isArray(item.itens)) {
      if (item.itens.length > 100) throw erro(400, "Pedido com itens demais.");
      limpo.itens = item.itens.map(validarItemPedido);
    }
  }
  return limpo;
}

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1000) / 1000);

function validarItemPedido(i) {
  if (!i || typeof i !== "object") throw erro(400, "Item do pedido inválido.");
  return {
    itemId: texto(i.itemId, 120),
    descricao: texto(i.descricao, 200),
    acabamento: texto(i.acabamento, 20),
    // como foi pedido (para corrigir a venda e para a via: "6 pç × 2,50 m"), além do cobrado
    quantidade: num(i.quantidade),
    comprimento: num(i.comprimento),
    precoManual: num(i.precoManual),
    totalManual: num(i.totalManual),
    descricaoLivre: texto(i.descricaoLivre, 200),
    quantidadeCobrada: num(i.quantidadeCobrada),
    unidade: texto(i.unidade, 20),
    custoTotal: num(i.custoTotal),
    precoTabela: num(i.precoTabela),
    tabelaTotal: num(i.tabelaTotal),
    precoUnitario: num(i.precoUnitario),
    vendaTotal: num(i.vendaTotal),
    variacaoPct: num(i.variacaoPct),
    motivo: texto(i.motivo, 200),
    ...(i.precoDigitado === true ? { precoDigitado: true } : {}),
  };
}

export function validarAcumulado(acc) {
  if (!acc || typeof acc !== "object") throw erro(400, "Acumulado inválido.");
  const limpo = {};
  for (const campo of CAMPOS_ACUMULADO) {
    const v = Number(acc[campo] ?? 0);
    if (!Number.isFinite(v)) throw erro(400, `Valor inválido em ${campo}.`);
    limpo[campo] = v;
  }
  return limpo;
}

// Banco sem a lista antiga (novo, ou zerado na virada) já está pronto: não há nada a migrar.
// A lista antiga só existe em bancos de antes da virada (e nos dados de teste antigos).
async function temListaAntiga(kv, k) {
  const l = desembrulhar(await kv.get(k.finance));
  return Array.isArray(l) && l.length > 0;
}
async function estaMigrado(kv, k) {
  return Boolean(await kv.get(k.migrado)) || !(await temListaAntiga(kv, k));
}
async function estaMigradoV2(kv, k) {
  return Boolean(await kv.get(k.migradoV2)) || !(await temListaAntiga(kv, k));
}

// Próximos números (V-000X e ORC-000X), para conferir depois de zerar sem gastar um número com teste
export async function proximosNumeros(kv, k) {
  const seq = async (c) => Number(desembrulhar(await kv.get(c)) || 0) + 1;
  return { venda: numeroVenda(await seq(k.vendaSeq)), orcamento: numeroOrcamento(await seq(k.orcSeq)) };
}

export async function lerTudo(kv, k) {
  const migrado = await estaMigrado(kv, k);
  const migradoV2 = await estaMigradoV2(kv, k);
  const configFinanceiro = desembrulhar(await kv.get(k.configFinanceiro)) || {};
  const saldos = await lerSaldos(kv, k);
  let financeItems, estornados = [];
  if (migrado) {
    const hash = (await kv.hgetall(k.lancamentos)) || {};
    const todos = Object.values(hash).map(desembrulhar).filter(Boolean);
    financeItems = todos.filter((i) => !i.excluido);
    // Estornados dos últimos 120 dias: aparecem riscados no Resumo do dia (não somam em nada)
    const limite = dataSP(Date.now() - 120 * 86400000);
    estornados = todos.filter((i) => i.excluido && i.v === 2 && dataSP(i.excluidoEm || i.competencia || "") >= limite);
  } else {
    financeItems = desembrulhar(await kv.get(k.finance)) || [];
  }
  const acumulado = desembrulhar(await kv.get(k.acumulado)) || null;
  return { migrado, migradoV2, financeItems, estornados, acumulado, configFinanceiro, saldos };
}

// Cópia exata de todas as chaves do sistema, com nomes sem prefixo
// (assim uma cópia da produção pode ser restaurada no preview para ensaio).
// Funcionários no backup e no Restaurar: só os campos conhecidos; recusa PIN aberto ou resumo fora do formato
const HEX = /^[0-9a-f]{16,128}$/;
function funcionariosDoBackup(hash) {
  const r = {};
  for (const [id, v] of Object.entries(hash || {})) {
    const f = desembrulhar(v);
    if (!f || typeof f !== "object") continue;
    if (!HEX.test(String(f.pin?.sal || "")) || !HEX.test(String(f.pin?.resumo || ""))) throw erro(400, `Funcionário ${texto(f.nome, 60) || id} sem o resumo do PIN no formato certo.`);
    if (!/^F[0-9a-z]{1,20}$/.test(String(f.id || id))) throw erro(400, "Funcionário com código inválido no arquivo.");
    r[String(f.id || id)] = { id: String(f.id || id), nome: texto(f.nome, 60).trim() || "Sem nome", ativo: f.ativo === true,
      ...(f.gerente === true ? { gerente: true } : {}),
      pin: { sal: f.pin.sal, resumo: f.pin.resumo }, criadoEm: texto(f.criadoEm, 40) || null, atualizadoEm: texto(f.atualizadoEm, 40) || null };
  }
  return r;
}

export async function montarBackup(kv, k) {
  return {
    app: "madeireira",
    versao: 1,
    ambiente: k.ambiente,
    criadoEm: new Date().toISOString(),
    chaves: {
      madeireira_finance: desembrulhar(await kv.get(k.finance)) ?? null,
      madeireira_acumulado: desembrulhar(await kv.get(k.acumulado)) ?? null,
      madeireira_lancamentos: (await kv.hgetall(k.lancamentos)) ?? null,
      madeireira_migrado_v1: (await kv.get(k.migrado)) ?? null,
      madeireira_precos_venda: (await kv.hgetall(k.precos)) ?? null,
      madeireira_config: desembrulhar(await kv.get(k.config)) ?? null,
      madeireira_config_financeiro: desembrulhar(await kv.get(k.configFinanceiro)) ?? null,
      madeireira_migrado_v2: (await kv.get(k.migradoV2)) ?? null,
      madeireira_orcamentos: (await kv.hgetall(k.orcamentos)) ?? null,
      madeireira_clientes: (await kv.hgetall(k.clientes)) ?? null,
      madeireira_orc_seq: (await kv.get(k.orcSeq)) ?? null,
      madeireira_cli_seq: (await kv.get(k.cliSeq)) ?? null,
      madeireira_venda_seq: (await kv.get(k.vendaSeq)) ?? null,
      madeireira_saldos: desembrulhar(await kv.get(k.saldos)) ?? null,
      madeireira_conferencias: (await kv.hgetall(k.conferencias)) ?? null,
      // nome, situação e o resumo criptográfico do PIN (scrypt + sal); o PIN em si nunca é guardado
      madeireira_funcionarios: funcionariosDoBackup((await kv.hgetall(k.funcionarios)) || {}),
      madeireira_estoque: (await kv.hgetall(k.estoque)) ?? null,
    },
  };
}

// Guarda uma cópia dentro do próprio KV antes de qualquer operação que substitui dados.
export async function salvarCopia(kv, k, motivo) {
  const backup = await montarBackup(kv, k);
  backup.motivo = motivo;
  const nome = `${k.prefixo}madeireira_backup_${backup.criadoEm.replace(/[:.]/g, "-")}_${motivo}`;
  await kv.set(nome, backup);
  await kv.lpush(k.backups, nome);
  const antigas = await kv.lrange(k.backups, MAX_COPIAS, -1);
  if (antigas && antigas.length) {
    await kv.del(...antigas);
    await kv.ltrim(k.backups, 0, MAX_COPIAS - 1);
  }
  return nome;
}

// Zerar banco (só para a virada, sem trazer histórico): apaga o movimento e mantém catálogo, preços e ajustes.
// Só funciona com PERMITIR_ZERAR=sim e com a trava de produção configurada (statusBanco().zerarPermitido).
// Apaga: lançamentos (vendas, despesas, fiado anterior), lista antiga e acumulado ("Saldos passados"), clientes,
// orçamentos, abertura, conferências e os contadores (a próxima venda é V-0001 e o próximo orçamento ORC-0001).
// Mantém: preços de venda, ajustes da calculadora, configuração financeira (com Ajustes › Impressão).
// Depois: o sistema fica pronto para lançar (sem "salvamento seguro" nem migração) e as cópias automáticas
// antigas saem do banco; fica só a "antes-de-zerar" (o backup também é baixado no aparelho antes).
export const CHAVES_ZERAR = ["finance", "acumulado", "lancamentos", "migrado", "trava", "migradoV2", "orcamentos", "orcSeq", "clientes", "cliSeq", "vendaSeq", "saldos", "conferencias", "estoque"];
export const CHAVES_MANTIDAS = ["precos", "config", "configFinanceiro", "backups"];

export async function zerarMovimento(kv, k, pedido, permitido) {
  if (!permitido) throw erro(403, "Zerar está desligado. Ele só funciona no dia da virada (PERMITIR_ZERAR=sim na Vercel, com a trava de produção ativa).");
  if (pedido?.confirmacao !== "ZERAR") throw erro(400, 'Digite ZERAR para confirmar.');
  const copia = await salvarCopia(kv, k, "antes-de-zerar");
  await kv.del(...CHAVES_ZERAR.map((c) => k[c]));
  // Pronto para lançar: o formato novo vale desde já (nada a migrar)
  const agora = new Date().toISOString();
  await kv.set(k.migrado, { em: agora, quantidade: 0, zerado: true });
  await kv.set(k.migradoV2, { em: agora, convertidos: 0, abertura: 0, zerado: true });
  // Cópias automáticas antigas (com dados de teste) saem; fica a de agora
  const antigas = ((await kv.lrange(k.backups, 0, -1)) || []).filter((n) => n !== copia);
  if (antigas.length) await kv.del(...antigas);
  await kv.del(k.backups);
  await kv.lpush(k.backups, copia);
  return { copia, apagadas: CHAVES_ZERAR.map((c) => k[c]), copiasApagadas: antigas.length, mantidas: CHAVES_MANTIDAS.map((c) => k[c]) };
}

export async function listarCopias(kv, k) {
  return (await kv.lrange(k.backups, 0, -1)) || [];
}

export async function lerCopia(kv, k, nome) {
  const nomes = await listarCopias(kv, k);
  if (!nomes.includes(nome)) throw erro(404, "Cópia não encontrada.");
  return kv.get(nome);
}

// Copia a lista antiga para o hash (um campo por lançamento). A lista antiga fica intacta.
export async function migrar(kv, k) {
  if (await estaMigrado(kv, k)) return { jaMigrado: true };
  const travou = await kv.set(k.trava, "1", { nx: true, ex: 60 });
  if (!travou) throw erro(409, "Migração já em andamento. Tente de novo em 1 minuto.");
  try {
    const copia = await salvarCopia(kv, k, "antes-da-migracao");
    const antigos = desembrulhar(await kv.get(k.finance)) || [];
    if (!Array.isArray(antigos)) throw erro(500, "Formato inesperado na lista antiga; nada foi alterado.");

    // Ids repetidos (dois lançamentos no mesmo milissegundo) não podem sumir: ganham sufixo.
    const porId = {};
    for (const item of antigos) {
      let id = String(item.id ?? "");
      if (!id) id = "semid";
      let n = 1;
      while (porId[id]) id = `${String(item.id ?? "semid")}-dup${n++}`;
      porId[id] = { ...item, id };
    }
    const qtd = Object.keys(porId).length;
    if (qtd) await kv.hset(k.lancamentos, porId);
    const gravados = qtd ? await kv.hlen(k.lancamentos) : 0;
    if (gravados < qtd) throw erro(500, `Só ${gravados} de ${qtd} lançamentos foram copiados. Migração não concluída.`);

    await kv.set(k.migrado, { em: new Date().toISOString(), quantidade: qtd, copia });
    return { migrados: qtd, copia };
  } finally {
    await kv.del(k.trava);
  }
}

async function exigirMigracao(kv, k) {
  if (!(await estaMigrado(kv, k))) {
    throw erro(409, "Faça o backup e ative o salvamento seguro antes de lançar.");
  }
}

// Cria ou edita lançamentos, um campo por id: nunca regrava a lista inteira.
// Trava curta por lançamento: duas gravações no mesmo registro (dois aparelhos ao mesmo tempo) passam uma
// de cada vez, e a segunda lê o que a primeira gravou. Sem isso, marcar impressão, atualizar um cheque ou
// estornar no instante de uma correção regravava o registro antigo e a correção se perdia.
export async function comTrava(kv, k, ids, fn) {
  const nomes = [...new Set(ids.filter(Boolean).map(String))].sort().map((id) => `${k.trava}:lanc:${id}`);
  const presas = [];
  try {
    for (const nome of nomes) {
      let ok = false;
      for (let t = 0; t < 60 && !ok; t++) {
        ok = Boolean(await kv.set(nome, "1", { nx: true, ex: 15 }));
        if (!ok) await new Promise((r) => setTimeout(r, 50));
      }
      if (!ok) throw erro(409, "Outro aparelho está gravando este lançamento agora. Tente de novo em instantes.");
      presas.push(nome);
    }
    return await fn();
  } finally {
    if (presas.length) await kv.del(...presas);
  }
}

// quem: { papel: "dono" } ou { papel: "funcionario", id, nome }. extras[id]: marcas dadas pelo servidor na venda do
// funcionário (precoDigitado, alertaFiado). Venda e recebimento novos guardam quem fez; corrigir mantém o original.
// Trava também o cliente do recebimento (dois aparelhos recebendo do mesmo cliente passam um de cada vez) e o
// orçamento que vira venda (dois aparelhos convertendo o mesmo: só um consegue)
const travasDe = (itens) => (Array.isArray(itens) && itens.length <= 50
  ? itens.flatMap((i) => [i?.id, i?.conta === "recebimento" && i.clienteId ? `cli-${i.clienteId}` : null, i?.orcamento ? `orc-${i.orcamento}` : null])
  : []);
export const salvarLancamentos = (kv, k, itens, quem = { papel: "dono" }, extras = {}) =>
  comTrava(kv, k, travasDe(itens), () => salvarLancamentosSemTrava(kv, k, itens, quem, extras));
export const marcarImpresso = (kv, k, id) => comTrava(kv, k, [id], () => marcarImpressoSemTrava(kv, k, id));
export const clienteDaVenda = (kv, k, p, quem = { papel: "dono" }) => comTrava(kv, k, [p?.id], () => clienteDaVendaSemTrava(kv, k, p, quem));
export const excluirLancamento = (kv, k, id) => comTrava(kv, k, [id], () => excluirLancamentoSemTrava(kv, k, id));
export const atualizarCheque = (kv, k, p) => comTrava(kv, k, [p?.id], () => atualizarChequeSemTrava(kv, k, p));

async function salvarLancamentosSemTrava(kv, k, itens, quem = { papel: "dono" }, extras = {}) {
  if (!Array.isArray(itens) || itens.length === 0 || itens.length > 50) {
    throw erro(400, "Envie de 1 a 50 lançamentos.");
  }
  await exigirMigracao(kv, k);
  const cfg = mesclarConfigFinanceiro(desembrulhar(await kv.get(k.configFinanceiro)) || {});
  // Lançamento novo (v2) é validado pelo plano de contas; o antigo continua aceito
  const limpos = itens.map((i) => (i && i.v === 2 ? validarLancamentoV2(i, cfg) : validarLancamento(i)));
  // O que o aparelho mandou além do lançamento: a versão que ele tinha na tela (correção)
  const brutos = Object.fromEntries(itens.filter(Boolean).map((i) => [String(i.id), i]));
  // Venda nova ganha um número curto e sequencial (V-0001…), dado aqui (o contador é atômico: dois
  // aparelhos ao mesmo tempo nunca recebem o mesmo número). Corrigir a venda mantém o número, a hora,
  // a marca de impressão e guarda o histórico ("corrigida em …, antes R$ X").
  const v2 = limpos.filter((i) => i.v === 2);
  const numeros = {};
  const agora = new Date().toISOString();
  const orcamentosAFechar = [];
  if (v2.length) {
    const atuais = (await kv.hmget(k.lancamentos, ...v2.map((i) => String(i.id)))) || {};
    // Custo dos itens pelo catálogo do servidor (dono e funcionário); a correção mantém o dos itens que não mudaram
    let catalogo = null;
    for (const i of v2) {
      if (i.conta !== "venda_produtos" || i.migrado || !Array.isArray(i.itens) || !i.itens.length) continue;
      catalogo ||= catalogoDoServidor(desembrulhar(await kv.get(k.config)) || {});
      const r = custoDosItens(i.itens, catalogo, { antesItens: desembrulhar(atuais[i.id])?.itens, custoDigitadoVale: quem.papel !== "funcionario" });
      i.itens = r.itens;
      i.cmv = r.cmv;
    }
    // Conferências antes de gravar qualquer coisa (nada fica gravado pela metade)
    for (const i of v2) {
      const antes = desembrulhar(atuais[i.id]);
      if (!antes) continue;
      if (antes.excluido) throw erro(409, `Essa ${antes.numero ? `venda ${antes.numero}` : "lançamento"} foi estornada${antes.excluidoEm ? " (talvez em outro aparelho)" : ""}. Recarregue a tela; para refazer, lance de novo.`);
      const base = brutos[i.id]?.versaoBase;
      if (base !== undefined && Number(base) !== Number(antes.versao || 0)) {
        throw erro(409, "Esse lançamento foi alterado em outro aparelho depois que você abriu a correção. Recarregue e corrija de novo.");
      }
      if (antes.conta === "venda_produtos" && i.conta !== "venda_produtos") throw erro(400, "Para trocar o tipo de receita de uma venda, estorne e lance de novo.");
    }
    // Recebimento de fiado: outro aparelho recebeu do mesmo cliente depois que esta tela leu o saldo? Pergunta antes
    // (nunca abate em dobro sem confirmar). O aparelho manda o último recebimento que conhecia (ultimoRecebimentoVisto).
    for (const i of v2) {
      const b = brutos[i.id] || {};
      if (i.conta !== "recebimento" || desembrulhar(atuais[i.id]) || b.ultimoRecebimentoVisto === undefined || b.confirmarOutro === true) continue;
      const todos = Object.values((await kv.hgetall(k.lancamentos)) || {}).map(desembrulhar).filter((l) => l && !l.excluido);
      const novos = todos.filter((l) => l.conta === "recebimento" && String(l.clienteId || "") === String(i.clienteId || "") && l.id !== i.id
        && String(l.criadoEm || "") > String(b.ultimoRecebimentoVisto || "")).sort((a, c) => String(a.criadoEm).localeCompare(String(c.criadoEm)));
      if (!novos.length) continue;
      const u = novos.at(-1);
      const cli = i.clienteId ? desembrulhar(await kv.hget(k.clientes, String(i.clienteId))) : null;
      const r = contasAReceber(todos, cfg, hojeSP(), cli ? [cli] : []);
      const aberto = r.porCliente.find((c) => String(c.clienteId) === String(i.clienteId))?.aberto ?? 0;
      const hora = new Date(u.criadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      const valor = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(u.value).replace(/\u00a0/g, " ");
      const e = erro(409, `Este cliente recebeu ${valor} às ${hora} por ${u.vendedor?.nome || "outro aparelho"}. Confirma outro recebimento?`);
      e.dados = { recebidoRecente: { id: u.id, valor: u.value, em: u.criadoEm, por: u.vendedor?.nome || "" }, aberto, ultimoRecebimento: u.criadoEm };
      throw e;
    }
    for (const i of v2) {
      if (i.conta === "venda_produtos" && i.orcamento && !desembrulhar(atuais[i.id])) {
        const orc = desembrulhar(await kv.hget(k.orcamentos, i.orcamento));
        if (orc && orc.status === "fechado" && orc.vendaId && orc.vendaId !== i.id) {
          const outra = desembrulhar(await kv.hget(k.lancamentos, String(orc.vendaId)));
          if (outra && !outra.excluido) throw erro(409, `O orçamento ${i.orcamento} já virou a venda ${outra.numero || outra.id}. Nada foi gravado.`);
        }
        if (orc && !orc.excluidoEm) orcamentosAFechar.push({ orc, vendaId: i.id, data: i.competencia });
      }
    }
    for (const i of v2) {
      const antes = desembrulhar(atuais[i.id]);
      i.criadoEm = antes?.criadoEm || agora;
      i.atualizadoEm = agora;
      i.versao = Number(antes?.versao || 0) + 1; // sobe a cada gravação: a correção manda a versão que tinha na tela
      if (i.conta === "venda_produtos" || i.conta === "recebimento") {
        i.vendedor = antes?.vendedor || (quem.papel === "funcionario" ? { tipo: "funcionario", id: quem.id, nome: quem.nome } : { tipo: "dono", nome: "Dono" });
        for (const m of ["precoDigitado", "alertaFiado"]) {
          const v = extras[i.id]?.[m] ?? antes?.[m];
          if (v) i[m] = v;
        }
      }
      if (i.conta !== "venda_produtos") continue;
      i.numero = antes ? antes.numero : numeroVenda(Number(await kv.incr(k.vendaSeq)));
      if (!i.numero) delete i.numero;
      else numeros[i.id] = i.numero;
      if (antes) {
        if (antes.impressoEm) i.impressoEm = antes.impressoEm;
        if (!i.clienteVia && antes.clienteVia) i.clienteVia = antes.clienteVia; // corrigir mantém os dados da via
        const mudou = centavosDe(antes.value) !== centavosDe(i.value) || JSON.stringify(antes.itens || null) !== JSON.stringify(i.itens || null)
          || JSON.stringify((antes.pagamentos || []).map((p) => [p.forma, p.valor])) !== JSON.stringify((i.pagamentos || []).map((p) => [p.forma, p.valor]));
        i.historico = [...(antes.historico || []), ...(mudou ? [{ em: agora, valorAntes: antes.value }] : [])].slice(-20);
        if (!i.historico.length) delete i.historico;
      }
    }
  }
  await kv.hset(k.lancamentos, Object.fromEntries(limpos.map((i) => [i.id, i])));
  // Venda de um orçamento: o orçamento fecha aqui mesmo, junto com a venda
  const fechados = [];
  for (const { orc, vendaId, data } of orcamentosAFechar) {
    const novo = { ...orc, status: "fechado", vendaId, fechadoEm: data, atualizadoEm: agora,
      historico: [...(orc.historico || []), { em: agora, evento: "fechado", vendaId }].slice(-50) };
    for (const c of ["motivoPerda", "motivoPerdaTexto", "perdidoEm"]) delete novo[c];
    await kv.hset(k.orcamentos, { [orc.id]: novo });
    fechados.push(orc.id);
  }
  return { salvos: limpos.length, numeros, orcamentosFechados: fechados };
}

export const numeroVenda = (n) => `V-${String(n).padStart(4, "0")}`;

// Primeira impressão das vias: a partir daí, a via reimpressa sai marcada "2ª impressão em DD/MM"
// "WhatsApp aberto em DD/MM HH:MM" (o sistema não sabe se a mensagem foi mandada, só que a conversa abriu)
export const whatsappAberto = (kv, k, id) => comTrava(kv, k, [id], async () => {
  const l = desembrulhar(await kv.hget(k.lancamentos, String(id || "")));
  if (!l || l.excluido) throw erro(404, "Venda não encontrada.");
  const novo = { ...l, whatsappAbertoEm: [...(l.whatsappAbertoEm || []), new Date().toISOString()].slice(-20) };
  await kv.hset(k.lancamentos, { [novo.id]: novo });
  return { whatsappAbertoEm: novo.whatsappAbertoEm };
});

// Cliente de uma venda já registrada: vincular a um cliente cadastrado e/ou guardar os dados da via
// (nome, telefone, endereço, documentos e observação de entrega) para quem não tem cadastro.
// Só muda o cliente; valor, itens e formas continuam (para isso, Corrigir).
async function clienteDaVendaSemTrava(kv, k, p, quem = { papel: "dono" }) {
  const l = desembrulhar(await kv.hget(k.lancamentos, String(p?.id || "")));
  if (!l || l.excluido) throw erro(404, "Venda não encontrada.");
  if (!RECEITA_CLIENTE.includes(l.conta)) throw erro(400, "Só vendas têm cliente na via.");
  let cad = null;
  if (p.clienteId) {
    cad = desembrulhar(await kv.hget(k.clientes, String(p.clienteId)));
    if (!cad) throw erro(404, "Cliente não encontrado no cadastro.");
  }
  const temFiado = (l.pagamentos || []).some((x) => x.forma === "fiado");
  if (temFiado && String(cad?.id || "") !== String(l.clienteId || "")) throw erro(409, "Venda no fiado: para trocar o cliente (quem deve), use Corrigir no Caixa › Lançamentos.");
  const via = p.clienteVia && typeof p.clienteVia === "object" ? limparClienteVia(p.clienteVia) : null;
  const agora = new Date().toISOString();
  const novo = { ...l, atualizadoEm: agora, versao: Number(l.versao || 0) + 1 };
  // Quem mudou os dados do cliente/entrega e quando (as últimas 20)
  novo.alteracoesCliente = [...(l.alteracoesCliente || []), { em: agora, por: quem.papel === "funcionario" ? quem.nome : "Dono", ...(quem.papel === "funcionario" ? { funcionarioId: quem.id } : {}) }].slice(-20);
  if (cad) { novo.clienteId = cad.id; novo.cliente = cad.nome; } else { delete novo.clienteId; }
  if (via && Object.values(via).some(Boolean)) {
    novo.clienteVia = via;
    if (!cad) novo.cliente = via.nome || l.cliente || "";
  } else delete novo.clienteVia;
  if (!cad && !novo.clienteVia) novo.cliente = "";
  await kv.hset(k.lancamentos, { [novo.id]: novo });
  return novo;
}
const RECEITA_CLIENTE = ["venda_produtos", "servicos", "frete_cobrado"];
const CAMPOS_CLIENTE_VIA = { nome: 120, telefone: 30, endereco: 160, bairro: 80, cidade: 80, uf: 2, documento: 20, ie: 20, obs: 300 };
function limparClienteVia(v) {
  const r = Object.fromEntries(Object.entries(CAMPOS_CLIENTE_VIA).map(([c, max]) => [c, texto(v[c], c === "uf" ? 20 : max).trim()]));
  r.uf = r.uf.toUpperCase() || "PR"; // a loja é do Paraná: a via sai com PR se ninguém mudar
  if (!/^[A-Z]{2}$/.test(r.uf)) throw erro(400, "Estado (UF) inválido: use as duas letras, ex. PR.");
  return r;
}

async function marcarImpressoSemTrava(kv, k, id) {
  const atual = desembrulhar(await kv.hget(k.lancamentos, String(id)));
  if (!atual) throw erro(404, "Venda não encontrada.");
  if (atual.impressoEm) return { impressoEm: atual.impressoEm, primeira: false };
  const impressoEm = new Date().toISOString();
  await kv.hset(k.lancamentos, { [atual.id]: { ...atual, impressoEm } });
  return { impressoEm, primeira: true };
}

// Exclusão "suave": o lançamento fica guardado com a marca de excluído.
async function excluirLancamentoSemTrava(kv, k, id) {
  await exigirMigracao(kv, k);
  const atual = desembrulhar(await kv.hget(k.lancamentos, String(id)));
  if (!atual) throw erro(404, "Lançamento não encontrado.");
  const agora = new Date().toISOString();
  await kv.hset(k.lancamentos, { [atual.id]: { ...atual, excluido: true, excluidoEm: agora, atualizadoEm: agora, versao: Number(atual.versao || 0) + 1 } });
  // Venda que veio de um orçamento: o orçamento volta para "Em aberto" (não conta mais como convertido)
  let orcamentoReaberto = null;
  if (atual.orcamento) {
    const orc = desembrulhar(await kv.hget(k.orcamentos, String(atual.orcamento)));
    if (orc && orc.status === "fechado" && String(orc.vendaId) === String(atual.id)) {
      const novo = { ...orc, status: "aberto", vendaIdAnterior: orc.vendaId, atualizadoEm: agora,
        historico: [...(orc.historico || []), { em: agora, evento: "reaberto (venda estornada)", vendaId: atual.id }].slice(-50) };
      delete novo.vendaId; delete novo.fechadoEm;
      await kv.hset(k.orcamentos, { [orc.id]: novo });
      orcamentoReaberto = orc.id;
    }
  }
  return { excluido: atual.id, orcamentoReaberto };
}

// Volta o sistema exatamente ao estado do arquivo (o backup do próprio sistema, /api/backup). Antes, guarda uma
// cópia do estado atual. O "Exportar" do sistema antigo não é aceito: a virada foi zerada, sem trazer o histórico.
export async function restaurar(kv, k, arquivo) {
  let alvo;
  if (arquivo?.app === "madeireira" && arquivo.chaves) {
    alvo = { ...arquivo.chaves };
  } else if (Array.isArray(arquivo?.financeItems) || Array.isArray(arquivo)) {
    throw erro(400, "Este arquivo é do sistema antigo. A virada foi feita do zero, sem trazer o histórico: use um backup deste sistema (Ajustes › Dados › Baixar backup).");
  } else {
    throw erro(400, "Arquivo de backup não reconhecido.");
  }
  const f = desembrulhar(alvo.madeireira_finance);
  if (f != null && !Array.isArray(f)) throw erro(400, "madeireira_finance deveria ser uma lista.");
  const l = alvo.madeireira_lancamentos;
  if (l != null && (typeof l !== "object" || Array.isArray(l))) throw erro(400, "madeireira_lancamentos inválido.");

  // Funcionários: conferidos antes de mexer em qualquer coisa (backup antigo, sem a chave, não mexe neles)
  const funcionarios = "madeireira_funcionarios" in alvo ? funcionariosDoBackup(alvo.madeireira_funcionarios) : null;

  const copia = await salvarCopia(kv, k, "antes-de-restaurar");

  const gravar = async (chave, valor) => (valor == null ? kv.del(chave) : kv.set(chave, valor));
  await gravar(k.finance, f);
  if (alvo.madeireira_acumulado !== undefined) await gravar(k.acumulado, alvo.madeireira_acumulado);
  await kv.del(k.lancamentos);
  if (l && Object.keys(l).length) await kv.hset(k.lancamentos, l);
  await gravar(k.migrado, alvo.madeireira_migrado_v1);
  // Preços e config só existem em backups a partir da Fase 1; backups antigos não mexem neles.
  if ("madeireira_precos_venda" in alvo) {
    const precos = alvo.madeireira_precos_venda;
    await kv.del(k.precos);
    if (precos && Object.keys(precos).length) await kv.hset(k.precos, precos);
  }
  if ("madeireira_config" in alvo) await gravar(k.config, alvo.madeireira_config);
  if ("madeireira_config_financeiro" in alvo) await gravar(k.configFinanceiro, alvo.madeireira_config_financeiro);
  if ("madeireira_migrado_v2" in alvo) await gravar(k.migradoV2, alvo.madeireira_migrado_v2);
  for (const [nome, chave] of [["madeireira_orcamentos", k.orcamentos], ["madeireira_clientes", k.clientes]]) {
    if (!(nome in alvo)) continue;
    await kv.del(chave);
    if (alvo[nome] && Object.keys(alvo[nome]).length) await kv.hset(chave, alvo[nome]);
  }
  if ("madeireira_orc_seq" in alvo) await gravar(k.orcSeq, alvo.madeireira_orc_seq);
  if ("madeireira_cli_seq" in alvo) await gravar(k.cliSeq, alvo.madeireira_cli_seq);
  if ("madeireira_venda_seq" in alvo) await gravar(k.vendaSeq, alvo.madeireira_venda_seq);
  if ("madeireira_saldos" in alvo) await gravar(k.saldos, alvo.madeireira_saldos);
  if ("madeireira_conferencias" in alvo) {
    await kv.del(k.conferencias);
    if (alvo.madeireira_conferencias && Object.keys(alvo.madeireira_conferencias).length) await kv.hset(k.conferencias, alvo.madeireira_conferencias);
  }
  // Estoque (contagens e entradas): backups antigos, sem a chave, não mexem nele
  if ("madeireira_estoque" in alvo) {
    const e = alvo.madeireira_estoque;
    if (e != null && (typeof e !== "object" || Array.isArray(e))) throw erro(400, "madeireira_estoque inválido.");
    await kv.del(k.estoque);
    if (e && Object.keys(e).length) await kv.hset(k.estoque, e);
  }
  if (funcionarios) {
    await kv.del(k.funcionarios);
    if (Object.keys(funcionarios).length) await kv.hset(k.funcionarios, funcionarios);
  }

  return {
    copia,
    lancamentos: l ? Object.keys(l).length : 0,
    listaAntiga: Array.isArray(f) ? f.length : 0,
    migrado: Boolean(alvo.madeireira_migrado_v1),
    funcionarios: funcionarios ? Object.keys(funcionarios).length : null,
  };
}

// --- Preços de venda e configuração (Fase 1) ---

// Ensaio: copia da loja (chaves sem prefixo) os preços de venda e os ajustes da calculadora (cepilhado,
// modificadores). Só LÊ da loja; grava só nas chaves do ensaio (preview:), com cópia antes.
export async function copiarDaLoja(kv, k) {
  if (k.prefixo !== "preview:") throw erro(403, "Só no ensaio.");
  const loja = chaves("production", "");
  if (loja.precos === k.precos) throw erro(403, "Só no ensaio.");
  const precos = (await kv.hgetall(loja.precos)) || {};
  const config = await kv.get(loja.config);
  const copia = await salvarCopia(kv, k, "antes-de-copiar-da-loja");
  await kv.del(k.precos);
  if (Object.keys(precos).length) await kv.hset(k.precos, precos);
  if (config != null) await kv.set(k.config, config);
  return { precos: Object.keys(precos).length, config: config != null, copia };
}

export async function lerPrecosEConfig(kv, k) {
  const precos = (await kv.hgetall(k.precos)) || {};
  const config = desembrulhar(await kv.get(k.config)) || {};
  return { precos, config };
}

// alteracoes: { "<item>|<acabamento>": número > 0 | null (apaga) }
export async function salvarPrecos(kv, k, alteracoes, chaveValida) {
  if (!alteracoes || typeof alteracoes !== "object" || Array.isArray(alteracoes)) throw erro(400, "Envie as alterações de preço.");
  const entradas = Object.entries(alteracoes);
  if (entradas.length === 0 || entradas.length > 1000) throw erro(400, "Envie de 1 a 1000 preços.");
  const gravar = {}, apagar = [];
  for (const [chave, valor] of entradas) {
    if (!chaveValida(chave)) throw erro(400, `Item não existe no catálogo: ${chave}`);
    if (valor == null || valor === "") { apagar.push(chave); continue; }
    const v = Number(valor);
    if (!Number.isFinite(v) || v <= 0 || v > 1e6) throw erro(400, `Preço inválido em ${chave}.`);
    gravar[chave] = Math.round(v * 100) / 100;
  }
  if (Object.keys(gravar).length) await kv.hset(k.precos, gravar);
  if (apagar.length) await kv.hdel(k.precos, ...apagar);
  return { salvos: Object.keys(gravar).length, removidos: apagar.length };
}

const PCT = (v, nome) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw erro(400, `Percentual inválido: ${nome}.`);
  return n;
};

export async function salvarConfig(kv, k, config, materiaisComCepilhado) {
  if (!config || typeof config !== "object") throw erro(400, "Config inválida.");
  const limpa = {
    modificadores: {
      selecionadaPct: PCT(config.modificadores?.selecionadaPct, "madeira selecionada"),
      ultimasPecasPct: PCT(config.modificadores?.ultimasPecasPct, "últimas peças"),
    },
    temCepilhado: {},
  };
  for (const id of materiaisComCepilhado) {
    if (config.temCepilhado && id in config.temCepilhado) limpa.temCepilhado[id] = Boolean(config.temCepilhado[id]);
  }
  await kv.set(k.config, limpa);
  return limpa;
}


// --- Financeiro v2 (Fase 2A) ---

const PAGO_COM_IDS = PAGO_COM.map((p) => p.id);
const dataOk = (d) => typeof d === "string" && DATA.test(d);
const centavosDe = (v) => Math.round(Number(v) * 100);

// Campos antigos derivados, para a tela antiga do caixa continuar certa até a Fase 2D
const METODO_LEGADO = {
  dinheiro: "dinheiro", pix_bradesco: "pix", pix_picpay: "pix", transferencia: "bradesco",
  debito: "debito", credito: "credito", credito_parcelado: "credito", cheque: "cheque", nao_informada: "", fiado: "",
  gaveta: "dinheiro", bradesco: "bradesco", picpay: "bradesco", cheque_emitido: "cheque",
};

function validarPagamento(p, cfg, permitirMigracao) {
  if (!p || typeof p !== "object") throw erro(400, "Pagamento inválido.");
  const forma = String(p.forma || "");
  if (!(forma in cfg.formas) || (forma === "nao_informada" && !permitirMigracao)) throw erro(400, `Forma de pagamento inválida: ${forma}`);
  const valor = Number(p.valor);
  if (!Number.isFinite(valor) || valor <= 0) throw erro(400, "Valor de pagamento inválido.");
  const limpo = { forma, conta: cfg.formas[forma].conta ?? null, valor: Math.round(valor * 100) / 100, tPag: texto(p.tPag || cfg.formas[forma].tPag, 3) };
  if (forma === "credito_parcelado") {
    const n = Number(p.parcelas);
    if (!Number.isInteger(n) || n < 2 || n > 12) throw erro(400, "Crédito parcelado: informe de 2 a 12 parcelas.");
    limpo.parcelas = n;
  }
  if (forma === "cheque") {
    const c = p.cheque || {};
    // Sem a data, o cheque entraria no banco no dia da venda: a data de compensação é obrigatória
    if (!dataOk(c.compensacao)) throw erro(400, "Informe a data de compensação do cheque (Compensa em).");
    limpo.cheque = { numero: texto(c.numero, 40), emissor: texto(c.emissor, 120), banco: texto(c.banco, 60), compensacao: c.compensacao };
    if (["bradesco", "picpay"].includes(c.contaDeposito)) limpo.cheque.contaDeposito = c.contaDeposito;
    if (dataOk(c.devolvidoEm)) limpo.cheque.devolvidoEm = c.devolvidoEm;
  }
  // Fiado: vira conta a receber; o vencimento combinado fica no pagamento (vazio = prazo padrão)
  // Conta corrente: sem vencimento (o cliente paga quando o valor acumula)
  if (forma === "fiado") {
    limpo.fiado = p.fiado?.contaCorrente === true ? { contaCorrente: true, vencimento: "" } : { vencimento: dataOk(p.fiado?.vencimento) ? p.fiado.vencimento : "" };
  }
  return limpo;
}

const CLIENTE_ID = /^[A-Za-z0-9_-]{1,40}$/;

// Cliente da venda ou do recebimento (id do cadastro + nome do momento).
// Venda fiado exige o cadastro (id); recebimento exige pelo menos o nome (cheque devolvido de quem não tem cadastro).
function clienteDoLancamento(item, { exigeId = false, exigeNome = false } = {}) {
  const id = item.clienteId == null || item.clienteId === "" ? null : String(item.clienteId);
  const nome = texto(item.cliente, 120).trim();
  if (id && !CLIENTE_ID.test(id)) throw erro(400, "Cliente inválido.");
  if ((exigeId && (!id || !nome)) || (exigeNome && !nome)) throw erro(400, "Fiado e recebimento precisam do cliente (escolha ou cadastre o cliente).");
  return { id, nome };
}

export function validarLancamentoV2(item, cfgSalva) {
  const cfg = mesclarConfigFinanceiro(cfgSalva);
  if (!item || typeof item !== "object") throw erro(400, "Lançamento inválido.");
  if (typeof item.id !== "string" || !ID.test(item.id)) throw erro(400, "Id inválido.");
  const valor = Number(item.value);
  if (!Number.isFinite(valor) || valor <= 0) throw erro(400, "Valor deve ser maior que zero.");
  const competencia = item.competencia || item.date;
  if (!dataOk(competencia)) throw erro(400, "Data inválida.");
  const base = {
    id: item.id, v: 2, value: Math.round(valor * 100) / 100, date: competencia, competencia,
    description: texto(item.description, 500),
  };
  for (const k of ["migrado", "abertura"]) if (item[k]) base[k] = true;

  // Transferência entre contas: não é receita nem despesa
  if (item.conta === "transferencia") {
    const contas = ["gaveta", "bradesco", "picpay", "cheques_carteira"];
    if (!contas.includes(item.de) || !contas.includes(item.para) || item.de === item.para) throw erro(400, "Transferência: escolha duas contas diferentes.");
    // O cheque sai da carteira e entra no banco sozinho, na data de compensação: transferir contaria duas vezes
    if (item.de === "cheques_carteira" || item.para === "cheques_carteira") throw erro(400, "Cheque em carteira não se transfere: ele entra no banco sozinho na data de compensação (Caixa › Cheques).");
    return { ...base, conta: "transferencia", de: item.de, para: item.para, category: "transferencia", type: "transfer", method: "" };
  }

  // Recebimento de fiado: o cliente paga (total ou parte) o que deve. Não é receita (ela entrou na venda):
  // só traz o dinheiro para a conta da forma usada (cheque vai para a carteira).
  if (item.conta === "recebimento") {
    const cli = clienteDoLancamento(item, { exigeNome: true });
    const pags = Array.isArray(item.pagamentos) ? item.pagamentos : [];
    if (pags.length < 1 || pags.length > 10) throw erro(400, "Informe de 1 a 10 formas de pagamento.");
    const pagamentos = pags.map((p) => validarPagamento(p, cfg, false));
    if (pagamentos.some((p) => p.forma === "fiado")) throw erro(400, "Recebimento não pode ser em fiado.");
    const soma = pagamentos.reduce((s, p) => s + centavosDe(p.valor), 0);
    if (soma !== centavosDe(base.value)) throw erro(400, `A soma das formas de pagamento (${(soma / 100).toFixed(2)}) é diferente do valor recebido (${base.value.toFixed(2)}).`);
    const r = { ...base, conta: "recebimento", category: "recebimento", type: "transfer", method: "", clienteId: cli.id, cliente: cli.nome, pagamentos };
    // Desconto no acerto (só o dono; o funcionário é recusado antes): quita a dívida junto com o valor recebido,
    // não entra no caixa e vai para o DRE como "Descontos concedidos"
    if (item.desconto != null && item.desconto !== "" && Number(item.desconto) !== 0) {
      const d = Math.round(Number(item.desconto) * 100) / 100;
      if (!Number.isFinite(d) || d < 0 || d > 1e6) throw erro(400, "Desconto inválido.");
      r.desconto = d;
    }
    const ids = Array.isArray(item.vendaIds) ? item.vendaIds.filter((x) => typeof x === "string" && ID.test(x)).slice(0, 50) : [];
    if (ids.length) r.vendaIds = ids;
    return r;
  }

  // Abertura (virada): o que o cliente já devia (vias da pasta). Vira conta a receber, sem receita nem CMV
  // (a venda aconteceu antes do sistema) e sem mexer no caixa.
  if (item.conta === "fiado_anterior") {
    const cli = clienteDoLancamento(item, { exigeId: true });
    // Conta corrente: sem vencimento
    const contaCorrente = item.contaCorrente === true;
    const vencimento = contaCorrente ? "" : dataOk(item.vencimento) ? item.vencimento : somarDias(competencia, cfg.fiado.prazoDias);
    const r = { ...base, conta: "fiado_anterior", category: "fiado_anterior", type: "transfer", method: "", clienteId: cli.id, cliente: cli.nome, vencimento,
      description: base.description || "Fiado anterior (pasta)" };
    if (contaCorrente) r.contaCorrente = true;
    // "Desde": data da via mais antiga do cliente na pasta (para "em aberto há X dias"); não pode ser depois da abertura
    if (item.desde) {
      if (!dataOk(item.desde) || item.desde > competencia) throw erro(400, "Data \"desde\" inválida: deve ser a da via mais antiga, até a data da abertura.");
      r.desde = item.desde;
    }
    return r;
  }

  // Abertura (virada): cheque que já estava na gaveta e não veio do sistema antigo. Ele já está dentro do
  // saldo "Cheques em carteira" da abertura; daqui para frente compensa (ou volta) como qualquer cheque.
  if (item.conta === "cheque_anterior") {
    const cli = clienteDoLancamento(item, {});
    const p = validarPagamento({ ...(item.pagamentos?.[0] || {}), forma: "cheque" }, cfg, false);
    if (centavosDe(p.valor) !== centavosDe(base.value)) throw erro(400, "Valor do cheque diferente do lançamento.");
    if (!p.cheque.compensacao) throw erro(400, "Informe a data de compensação do cheque.");
    const r = { ...base, conta: "cheque_anterior", category: "cheque_anterior", type: "transfer", method: "", pagamentos: [p],
      description: base.description || `Cheque em carteira na abertura${p.cheque.numero ? ` nº ${p.cheque.numero}` : ""}` };
    if (cli.nome) r.cliente = cli.nome;
    if (cli.id) r.clienteId = cli.id;
    return r;
  }

  const conta = contaPorId[item.conta];
  if (!conta) throw erro(400, `Conta inválida: ${item.conta}`);
  if (conta.pedeDescricao && !String(base.description || "").trim()) throw erro(400, 'Despesa "Outros": descreva o que foi (ex.: conserto do portão).');
  const natureza = naturezaDaConta(conta.id);
  const limpo = { ...base, conta: conta.id, category: categoriaLegada(conta.id), type: natureza === "entrada" ? "income" : "expense" };
  if (item.classificar) limpo.classificar = conta.id.startsWith("classificar_");
  if (item.sugestao && typeof item.sugestao === "object") {
    limpo.sugestao = { conta: texto(item.sugestao.conta, 40), vendaId: texto(item.sugestao.vendaId, 60), motivo: texto(item.sugestao.motivo, 200) };
  }
  if (item.contaOriginal) limpo.contaOriginal = texto(item.contaOriginal, 40);

  if (natureza === "entrada" && ["venda_produtos", "frete_cobrado", "servicos"].includes(conta.id)) {
    const pags = Array.isArray(item.pagamentos) ? item.pagamentos : [];
    if (pags.length < 1 || pags.length > 10) throw erro(400, "Informe de 1 a 10 formas de pagamento.");
    limpo.pagamentos = pags.map((p) => validarPagamento(p, cfg, Boolean(item.migrado)));
    const soma = limpo.pagamentos.reduce((s, p) => s + centavosDe(p.valor), 0);
    if (soma !== centavosDe(limpo.value)) throw erro(400, `A soma das formas de pagamento (${(soma / 100).toFixed(2)}) é diferente do total (${limpo.value.toFixed(2)}).`);
    limpo.method = METODO_LEGADO[limpo.pagamentos[0].forma] ?? "";
    if (limpo.method === "cheque") {
      const c = limpo.pagamentos[0].cheque || {};
      Object.assign(limpo, { checkNumber: c.numero || "", checkIssuer: c.emissor || "", checkDate: c.compensacao || "" });
    }
    if (item.nfe) limpo.nfe = texto(item.nfe, 20);
    // Com fiado, o cliente é obrigatório e o vencimento vazio vira data + prazo padrão
    const temFiado = limpo.pagamentos.some((p) => p.forma === "fiado");
    const cli = clienteDoLancamento(item, { exigeId: temFiado });
    if (cli.nome) limpo.cliente = cli.nome;
    if (cli.id) limpo.clienteId = cli.id;
    // Dados do cliente para a via (quem não tem cadastro): nome, telefone, endereço, documentos, entrega
    if (item.clienteVia && typeof item.clienteVia === "object") {
      const via = limparClienteVia(item.clienteVia);
      if (Object.values(via).some(Boolean)) limpo.clienteVia = via;
    }
    for (const p of limpo.pagamentos) {
      if (p.forma === "fiado" && !p.fiado.vencimento && !p.fiado.contaCorrente) p.fiado.vencimento = somarDias(competencia, cfg.fiado.prazoDias);
    }
    if (item.cmv != null && item.cmv !== "") {
      const cmv = Number(item.cmv);
      if (!Number.isFinite(cmv) || cmv < 0) throw erro(400, "CMV inválido.");
      limpo.cmv = Math.round(cmv * 100) / 100;
    }
    if (item.origem === "calculadora") limpo.origem = "calculadora";
    if (/^ORC-\d{4,}$/.test(String(item.orcamento || ""))) limpo.orcamento = item.orcamento;
    if (Array.isArray(item.itens)) limpo.itens = item.itens.slice(0, 100).map(validarItemPedido);
    if (num(item.tabelaTotal) != null) limpo.tabelaTotal = num(item.tabelaTotal);
    // Frete cobrado junto com a venda (opcional): já está dentro do valor e das formas de pagamento
    if (item.frete != null && item.frete !== "" && Number(item.frete) !== 0) {
      const frete = Math.round(Number(item.frete) * 100) / 100;
      if (!Number.isFinite(frete) || frete < 0 || frete >= limpo.value) throw erro(400, "Frete inválido: precisa ser maior que zero e menor que o total da venda.");
      limpo.frete = frete;
    }
    if (num(item.variacao) != null) limpo.variacao = num(item.variacao);
    if (item.motivo) limpo.motivo = texto(item.motivo, 200);
    return limpo;
  }

  // Saídas (e entradas sem pagamento, como rendimentos e aporte): "Pago com" obrigatório
  if (!item.abertura) {
    if (!PAGO_COM_IDS.includes(item.pagoCom)) throw erro(400, 'Escolha "Pago com" (Gaveta, Bradesco, PicPay ou Cheque emitido).');
    limpo.pagoCom = item.pagoCom;
    limpo.dataPagamento = dataOk(item.dataPagamento) ? item.dataPagamento : competencia;
    limpo.method = METODO_LEGADO[item.pagoCom];
    if (item.pagoCom === "cheque_emitido") {
      const c = item.chequeEmitido || {};
      const contaCheque = ["bradesco", "picpay"].includes(c.conta) ? c.conta : "bradesco";
      limpo.chequeEmitido = { numero: texto(c.numero, 40), favorecido: texto(c.favorecido, 120), compensacao: dataOk(c.compensacao) ? c.compensacao : limpo.dataPagamento, conta: contaCheque };
      Object.assign(limpo, { checkNumber: limpo.chequeEmitido.numero, checkIssuer: limpo.chequeEmitido.favorecido, checkDate: limpo.chequeEmitido.compensacao });
    }
  } else {
    limpo.method = "";
  }
  if (item.fornecedor) limpo.fornecedor = texto(item.fornecedor, 120);
  if (conta.id === "investimento" && item.vidaUtilMeses) {
    const n = Number(item.vidaUtilMeses);
    if (!Number.isInteger(n) || n < 1 || n > 600) throw erro(400, "Vida útil inválida (meses).");
    limpo.vidaUtilMeses = n;
  }
  // Salário: vínculo CLT (padrão), não CLT ou pró-labore (FGTS e provisão só sobre CLT)
  if (conta.id === "salarios") limpo.vinculo = VINCULOS_SALARIO.includes(item.vinculo) ? item.vinculo : "clt";
  // Compras: itens opcionais, para ligar estoque por item no futuro
  if (["compra_material", "frete_compras"].includes(conta.id) && Array.isArray(item.itens)) limpo.itens = item.itens.slice(0, 100).map(validarItemPedido);
  return limpo;
}

// Migração para o financeiro novo: converte os lançamentos antigos e cria a abertura de agosto.
// Não apaga nada: os campos antigos continuam em cada lançamento e há cópia antes.
export async function migrarV2(kv, k) {
  await exigirMigracao(kv, k);
  const ja = await kv.get(k.migradoV2);
  if (ja) return { jaMigrado: true, ...desembrulhar(ja) };
  const travou = await kv.set(k.trava, "2", { nx: true, ex: 120 });
  if (!travou) throw erro(409, "Migração já em andamento. Tente de novo em 2 minutos.");
  try {
    const copia = await salvarCopia(kv, k, "antes-da-migracao-v2");
    const cfg = mesclarConfigFinanceiro(desembrulhar(await kv.get(k.configFinanceiro)) || {});
    const hash = (await kv.hgetall(k.lancamentos)) || {};
    const itens = Object.values(hash).map(desembrulhar).filter(Boolean);
    const idsVenda = new Set(itens.filter((i) => i.category === "venda").map((i) => String(i.id)));
    const convertidos = {};
    for (const i of itens) if (i.v !== 2) convertidos[i.id] = converterLancamento(i, cfg.formas, idsVenda);
    const abertura = lancamentosDeAbertura(desembrulhar(await kv.get(k.acumulado)));
    for (const a of abertura) if (!(a.id in hash)) convertidos[a.id] = a;
    if (Object.keys(convertidos).length) await kv.hset(k.lancamentos, convertidos);
    const resumo = { em: new Date().toISOString(), convertidos: Object.keys(convertidos).length - abertura.length, abertura: abertura.length, copia };
    await kv.set(k.migradoV2, resumo);
    return resumo;
  } finally {
    await kv.del(k.trava);
  }
}

// Reclassificação em lote: muda a conta (ou aceita a sugestão) e, em vendas, a forma de pagamento.
const VINCULOS_SALARIO = ["clt", "nao_clt", "pro_labore"];

export async function reclassificar(kv, k, pedido) {
  const { ids, conta, forma, aceitarSugestao, vinculo } = pedido || {};
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000) throw erro(400, "Selecione de 1 a 1000 lançamentos.");
  if (!conta && !forma && !aceitarSugestao && !vinculo) throw erro(400, "Escolha a conta, a forma de pagamento, o vínculo ou aceitar as sugestões.");
  if (vinculo && !VINCULOS_SALARIO.includes(vinculo)) throw erro(400, `Vínculo inválido: ${vinculo}`);
  if (conta && !contaPorId[conta]) throw erro(400, `Conta inválida: ${conta}`);
  const cfg = mesclarConfigFinanceiro(desembrulhar(await kv.get(k.configFinanceiro)) || {});
  if (forma && (!(forma in cfg.formas) || forma === "nao_informada")) throw erro(400, `Forma inválida: ${forma}`);
  if (!(await estaMigradoV2(kv, k))) throw erro(409, "Faça primeiro a migração para o financeiro novo.");

  const atuais = (await kv.hmget(k.lancamentos, ...ids.map(String))) || {};
  const alterados = {};
  const ignorados = [];
  for (const id of ids.map(String)) {
    const item = desembrulhar(atuais[id]);
    if (!item || item.excluido) { ignorados.push({ id, motivo: "não encontrado" }); continue; }
    if (["recebimento", "fiado_anterior", "cheque_anterior"].includes(item.conta)) { ignorados.push({ id, motivo: "recebimento ou item da abertura" }); continue; }
    if (forma === "fiado" || (forma && (item.pagamentos || []).some((p) => p.forma === "fiado"))) { ignorados.push({ id, motivo: "fiado não se troca em lote" }); continue; }
    const novo = { ...item };
    if (vinculo) {
      if (item.conta !== "salarios") { ignorados.push({ id, motivo: "não é salário" }); continue; }
      alterados[id] = { ...novo, vinculo };
      continue;
    }
    const sug = aceitarSugestao ? sugestaoDe(item) : null;
    const destino = aceitarSugestao ? sug?.conta : conta;
    if (destino) {
      if (item.conta === "transferencia") { ignorados.push({ id, motivo: "transferência" }); continue; }
      const eraEntrada = naturezaDaConta(item.conta) === "entrada";
      if (eraEntrada !== (naturezaDaConta(destino) === "entrada")) { ignorados.push({ id, motivo: "entrada e saída não se trocam" }); continue; }
      if (!novo.contaOriginal) novo.contaOriginal = item.conta;
      novo.conta = destino;
      novo.category = categoriaLegada(destino);
      novo.classificar = destino.startsWith("classificar_");
      if (!novo.classificar) delete novo.classificar;
      // Guia de DAS/FGTS: competência no mês a que a guia se refere (o caixa fica na data do pagamento)
      if (sug?.competencia && sug.competencia !== item.competencia) {
        if (!novo.competenciaOriginal) novo.competenciaOriginal = item.competencia;
        novo.competencia = sug.competencia;
        if (!novo.dataPagamento) novo.dataPagamento = item.competencia;
      }
    } else if (aceitarSugestao) {
      ignorados.push({ id, motivo: "sem sugestão" });
      continue;
    }
    if (forma) {
      if (!Array.isArray(item.pagamentos) || item.pagamentos.length !== 1) { ignorados.push({ id, motivo: "não é venda com uma só forma" }); continue; }
      const p = item.pagamentos[0];
      if (!novo.formaOriginal) novo.formaOriginal = p.forma;
      novo.pagamentos = [{ ...p, forma, conta: cfg.formas[forma].conta, tPag: cfg.formas[forma].tPag }];
      novo.method = METODO_LEGADO[forma] ?? "";
    }
    alterados[id] = novo;
  }
  if (Object.keys(alterados).length) {
    await salvarCopia(kv, k, "antes-de-reclassificar");
    await kv.hset(k.lancamentos, alterados);
  }
  return { alterados: Object.keys(alterados).length, ignorados };
}

const pct = (v, nome) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw erro(400, `Percentual inválido: ${nome}.`);
  return n;
};
const dias = (v, nome) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw erro(400, `Prazo inválido: ${nome}.`);
  return n;
};

// Ajustes › Impressão: cabeçalho, avisos do rodapé, linha do Pix e o logo (opcional, imagem pequena)
const CAMPOS_IMPRESSAO = { nome: 80, cnpj: 30, endereco: 160, cidade: 160, telefone: 60, whatsapp: 60, email: 100, instagram: 80, pix: 160, avisos: 600 };
export function limparImpressao(i = {}) {
  const r = Object.fromEntries(Object.entries(CAMPOS_IMPRESSAO).map(([campo, max]) => [campo, texto(i?.[campo], max).trim()]));
  const logo = String(i?.logo || "");
  if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw erro(400, "Logo inválido: envie uma imagem PNG ou JPG.");
  if (logo.length > 300000) throw erro(400, "Logo grande demais: use uma imagem menor (até uns 200 KB).");
  r.logo = logo;
  r.mostrarVendedor = i?.mostrarVendedor === true; // primeiro nome do vendedor em letra pequena na via (padrão: não)
  return r;
}

export async function salvarConfigFinanceiro(kv, k, config) {
  // Parte da configuração (ex.: só Financeiro ou só Impressão): o resto continua como está salvo
  const c = juntarConfig(desembrulhar(await kv.get(k.configFinanceiro)) || {}, config || {});
  const limpa = structuredClone(CONFIG_FINANCEIRO_PADRAO);
  const contasValidas = ["gaveta", "bradesco", "picpay", "cheques_carteira", null];
  for (const id of Object.keys(limpa.formas)) {
    const f = c.formas[id] || {};
    if (!contasValidas.includes(f.conta ?? null)) throw erro(400, `Conta de destino inválida para ${id}.`);
    if (!/^\d{2}$/.test(String(f.tPag))) throw erro(400, `Código tPag inválido para ${id} (2 dígitos).`);
    limpa.formas[id] = { conta: f.conta ?? null, tPag: String(f.tPag) };
  }
  limpa.cartao.debito = { taxaPct: pct(c.cartao.debito.taxaPct, "débito"), prazoDias: dias(c.cartao.debito.prazoDias, "débito") };
  limpa.cartao.credito = { taxaPct: pct(c.cartao.credito.taxaPct, "crédito"), prazoDias: dias(c.cartao.credito.prazoDias, "crédito") };
  for (const n of Object.keys(limpa.cartao.parcelado.taxaPctPorParcelas)) {
    limpa.cartao.parcelado.taxaPctPorParcelas[n] = pct(c.cartao.parcelado.taxaPctPorParcelas[n], `parcelado ${n}x`);
  }
  limpa.cartao.parcelado.prazoDias = dias(c.cartao.parcelado.prazoDias, "parcelado");
  limpa.cmv.margemPadraoPct = pct(c.cmv.margemPadraoPct, "margem padrão");
  limpa.cmv.mesesMedia = Math.min(12, Math.max(1, Math.round(Number(c.cmv.mesesMedia) || 3)));
  limpa.pessoal = {
    provisao13FeriasLigada: Boolean(c.pessoal.provisao13FeriasLigada),
    provisaoPct: pct(c.pessoal.provisaoPct, "provisão"),
    fgtsPct: pct(c.pessoal.fgtsPct, "FGTS"),
    estimarFgts: Boolean(c.pessoal.estimarFgts),
  };
  limpa.impostos.regime = ["simples_nacional", "lucro_presumido", "outro"].includes(c.impostos.regime) ? c.impostos.regime : "simples_nacional";
  limpa.impostos.estimarSimples = Boolean(c.impostos.estimarSimples);
  limpa.impostos.rbt12 = c.impostos.rbt12 == null || c.impostos.rbt12 === "" ? null : Number(c.impostos.rbt12);
  if (limpa.impostos.rbt12 != null && !(limpa.impostos.rbt12 > 0)) throw erro(400, "RBT12 inválido.");
  if (Array.isArray(c.impostos.tabelaSimples) && c.impostos.tabelaSimples.every((f) => Array.isArray(f) && f.length === 3 && f.every((x) => Number.isFinite(Number(x))))) {
    limpa.impostos.tabelaSimples = c.impostos.tabelaSimples.map((f) => f.map(Number));
  }
  limpa.depreciacaoLigada = Boolean(c.depreciacaoLigada);
  limpa.estimativasContabeis = c.estimativasContabeis === true;
  // Cabeçalho das vias (Ajustes › Impressão)
  limpa.impressao = limparImpressao(c.impressao);
  // Funcionários: desconto máximo por item (padrão 5%, até 100%)
  const desc = Number(c.funcionarios?.descontoMaxPct ?? 5);
  if (!Number.isFinite(desc) || desc < 0 || desc > 100) throw erro(400, "Desconto máximo do funcionário inválido (0 a 100%).");
  limpa.funcionarios = { descontoMaxPct: Math.round(desc * 100) / 100 };
  limpa.estoque = {
    inicial: Number(c.estoque.inicial) || 0,
    dataInicial: dataOk(c.estoque.dataInicial) ? c.estoque.dataInicial : null,
    porItem: false, // reservado para o estoque por item (fase futura)
  };
  const o = c.orcamentos;
  const inteiro = (v, min, max, nome) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw erro(400, `Valor inválido: ${nome}.`);
    return n;
  };
  limpa.orcamentos = {
    validadeDias: inteiro(o.validadeDias, 1, 90, "validade do orçamento"),
    diasParaCobrar: inteiro(o.diasParaCobrar, 1, 60, "dias para cobrar"),
    diasAmarelo: inteiro(o.diasAmarelo, 1, 60, "dias para ficar amarelo"),
    modelos: (Array.isArray(o.modelos) ? o.modelos : []).map((m) => texto(m, 600).trim()).filter(Boolean).slice(0, 5),
  };
  if (!limpa.orcamentos.modelos.length) throw erro(400, "Deixe pelo menos um modelo de mensagem de cobrança.");
  limpa.cheques = { contaDeposito: ["bradesco", "picpay"].includes(c.cheques?.contaDeposito) ? c.cheques.contaDeposito : "bradesco" };
  limpa.fiado = { ligado: c.fiado?.ligado !== false, prazoDias: inteiro(c.fiado?.prazoDias ?? 30, 1, 365, "prazo do fiado (1 a 365 dias)") };
  await kv.set(k.configFinanceiro, limpa);
  return limpa;
}


// --- Orçamentos e clientes ---

function itemOrcamento(i) {
  if (!i || typeof i !== "object") throw erro(400, "Item do orçamento inválido.");
  return {
    itemId: texto(i.itemId, 120),
    acabamento: texto(i.acabamento, 20),
    quantidade: num(i.quantidade),
    comprimento: num(i.comprimento),
    quantidadeCobrada: num(i.quantidadeCobrada),
    descricao: texto(i.descricao, 200),
    descricaoLivre: texto(i.descricaoLivre, 120),
    quantidadeTexto: texto(i.quantidadeTexto, 80),
    unidade: texto(i.unidade, 20),
    precoTabela: num(i.precoTabela),
    tabelaTotal: num(i.tabelaTotal),
    precoUnitario: num(i.precoUnitario),
    vendaTotal: num(i.vendaTotal),
    custoTotal: num(i.custoTotal),
    variacaoPct: num(i.variacaoPct),
    motivo: texto(i.motivo, 200),
  };
}

function valoresOrcamento(d) {
  if (!Array.isArray(d.itens) || d.itens.length < 1 || d.itens.length > 100) throw erro(400, "O orçamento precisa ter de 1 a 100 itens.");
  const itens = d.itens.map(itemOrcamento);
  if (itens.some((i) => i.vendaTotal == null)) throw erro(400, "Há item sem preço no orçamento.");
  const total = Number(d.total);
  if (!Number.isFinite(total) || total <= 0) throw erro(400, "Total do orçamento inválido.");
  // Frete opcional, à parte dos itens; o total já inclui o frete
  const frete = d.frete == null || d.frete === "" ? 0 : Math.round(Number(d.frete) * 100) / 100;
  if (!Number.isFinite(frete) || frete < 0 || frete >= total) throw erro(400, "Frete do orçamento inválido.");
  return {
    itens,
    total: Math.round(total * 100) / 100,
    frete,
    custo: num(d.custo),
    margem: num(d.margem),
    tabelaTotal: num(d.tabelaTotal),
    variacao: num(d.variacao),
    motivoGeral: texto(d.motivoGeral, 200),
  };
}

const dataDe = (d) => (dataOk(d) ? d : hojeSP());

export async function listarOrcamentos(kv, k) {
  const orcamentos = Object.values((await kv.hgetall(k.orcamentos)) || {}).map(desembrulhar).filter(Boolean);
  const clientes = Object.values((await kv.hgetall(k.clientes)) || {}).map(desembrulhar).filter(Boolean);
  return { orcamentos, clientes };
}

// Cria (número novo) ou edita (mesmo número) um orçamento
// Quem criou e quem editou por último ficam no orçamento. Duas pessoas editando o mesmo: a segunda a gravar
// recebe o aviso (versaoBase = a versão que ela abriu) em vez de apagar o que a primeira fez.
const autor = (quem) => (quem?.papel === "funcionario" ? { tipo: "funcionario", id: quem.id, nome: quem.nome } : { tipo: "dono", nome: "Dono" });
function conferirVersaoOrcamento(atual, versaoBase) {
  if (versaoBase === undefined || versaoBase === null) return;
  if (Number(versaoBase) === Number(atual.versao || 0)) return;
  const quem = atual.editadoPor?.nome || atual.criadoPor?.nome || "outra pessoa";
  const hora = new Date(atual.editadoEm || atual.atualizadoEm || Date.now()).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  throw erro(409, `Este orçamento foi alterado por ${quem} às ${hora}. Recarregue para ver.`);
}

export async function salvarOrcamento(kv, k, d, cfgSalva, quem = { papel: "dono" }) {
  if (!d || typeof d !== "object") throw erro(400, "Orçamento inválido.");
  const cfg = mesclarConfigFinanceiro(cfgSalva);
  const nome = texto(d.cliente?.nome, 120).trim();
  if (!nome) throw erro(400, "Informe o nome do cliente.");
  const tel = normalizarTelefone(d.cliente?.telefone);
  if (!tel.ok) throw erro(400, tel.erro);
  if (!(d.origem in ORIGENS)) throw erro(400, "Escolha a origem: Balcão, WhatsApp ou Telefone.");
  const validadeDias = Number(d.validadeDias ?? cfg.orcamentos.validadeDias);
  if (!Number.isInteger(validadeDias) || validadeDias < 1 || validadeDias > 90) throw erro(400, "Validade inválida (1 a 90 dias).");
  const hoje = dataDe(d.hoje);
  const valores = valoresOrcamento(d);
  const agora = new Date().toISOString();
  // Confere antes de mexer em qualquer coisa: orçamento recusado não altera o cadastro do cliente
  const atual = d.id ? desembrulhar(await kv.hget(k.orcamentos, String(d.id))) : null;
  if (d.id) {
    if (!atual) throw erro(404, "Orçamento não encontrado.");
    if (atual.status === "fechado") throw erro(409, "Orçamento fechado (virou venda) não pode ser editado. Use Duplicar.");
    if (atual.excluidoEm) throw erro(409, "Orçamento está na lixeira. Restaure antes de editar.");
    conferirVersaoOrcamento(atual, d.versaoBase);
  }
  // Cliente do orçamento: vinculado (id), ou o cadastrado com esse WhatsApp, ou um cadastro novo só se pediu
  // "Salvar como cliente"; senão os dados ficam só no orçamento (como na venda avulsa)
  let cliente = null;
  if (d.cliente?.id) cliente = desembrulhar(await kv.hget(k.clientes, String(d.cliente.id)));
  if (!cliente) cliente = (await clienteRepetido(kv, k, { telefone: tel.digitos }))?.cliente || null;
  if (!cliente && d.salvarCliente) cliente = await salvarCliente(kv, k, { ...(d.clienteVia || {}), nome, telefone: tel.formatado }, quem);
  const clienteOrc = cliente ? { id: cliente.id, nome: cliente.nome, telefone: cliente.telefone || tel.formatado } : { nome, telefone: tel.formatado };
  const viaOrc = d.clienteVia && typeof d.clienteVia === "object" ? limparClienteVia({ ...d.clienteVia, nome, telefone: tel.formatado }) : null;

  if (d.id) {
    const editado = {
      ...atual, ...valores,
      cliente: clienteOrc,
      ...(viaOrc ? { clienteVia: viaOrc } : {}),
      origem: d.origem, obs: texto(d.obs, 500), validadeDias, validoAte: somarDias(hoje, validadeDias),
      editadoEm: agora, editadoPor: autor(quem), versao: Number(atual.versao || 0) + 1,
      historico: [...(atual.historico || []), { em: agora, evento: "editado", total: valores.total, por: autor(quem).nome }].slice(-50),
    };
    await kv.hset(k.orcamentos, { [editado.id]: editado });
    return editado;
  }

  const numero = Number(await kv.incr(k.orcSeq));
  const orc = {
    id: numeroOrcamento(numero), numero, data: hoje, criadoEm: agora, ...valores,
    cliente: clienteOrc,
    ...(viaOrc ? { clienteVia: viaOrc } : {}),
    origem: d.origem, obs: texto(d.obs, 500), validadeDias, validoAte: somarDias(hoje, validadeDias),
    status: "aberto", contatos: [], historico: [{ em: agora, evento: "criado", total: valores.total, por: autor(quem).nome }],
    criadoPor: autor(quem), versao: 1,
  };
  if (d.duplicadoDe) orc.duplicadoDe = texto(d.duplicadoDe, 20);
  await kv.hset(k.orcamentos, { [orc.id]: orc });
  return orc;
}

// Situações: Em aberto -> Fechado (virou venda) ou Perdido. Quem muda a situação são as ações:
// contato, perdido, fechar, reabrir, precos (atualizar pela tabela), excluir e restaurar (lixeira).
// "aguardando" (dados antigos) conta como Em aberto.
// Excluir para sempre: apaga do banco de vez (o número não volta a ser usado). Convertido em venda, não.
// Esvaziar lixeira: apaga de vez todos os que estão na lixeira.
export async function excluirOrcamentosParaSempre(kv, k, p) {
  if (p?.confirmacao !== "EXCLUIR") throw erro(400, "Digite EXCLUIR para confirmar.");
  const todos = Object.values((await kv.hgetall(k.orcamentos)) || {}).map(desembrulhar).filter(Boolean);
  let alvo;
  if (p.acao === "esvaziar_lixeira") alvo = todos.filter((o) => o.excluidoEm && o.status !== "fechado");
  else {
    const o = todos.find((x) => x.id === String(p.id || ""));
    if (!o) throw erro(404, "Orçamento não encontrado.");
    if (o.status === "fechado") throw erro(409, "Orçamento convertido em venda não pode ser excluído. Para desfazer, estorne a venda no Caixa.");
    alvo = [o];
  }
  if (alvo.length) await kv.hdel(k.orcamentos, ...alvo.map((o) => o.id));
  return { apagados: alvo.map((o) => o.id) };
}

export async function atualizarOrcamento(kv, k, p, quem = { papel: "dono" }) {
  if (p?.acao === "excluir_sempre" || p?.acao === "esvaziar_lixeira") return { ...(await excluirOrcamentosParaSempre(kv, k, p)), id: p.id || null };
  const orc = desembrulhar(await kv.hget(k.orcamentos, String(p?.id || "")));
  if (!orc) throw erro(404, "Orçamento não encontrado.");
  const agora = new Date().toISOString();
  const novo = { ...orc, atualizadoEm: agora };
  const hist = (evento, extra = {}) => { novo.historico = [...(orc.historico || []), { em: agora, evento, ...extra }].slice(-50); };
  if (orc.excluidoEm && p.acao !== "restaurar") throw erro(409, "Orçamento está na lixeira. Restaure antes.");
  switch (p.acao) {
    case "contato": {
      const tipo = p.tipo === "cobrar" ? "cobrar" : "enviar";
      novo.contatos = [...(orc.contatos || []), { em: agora, tipo }].slice(-100);
      novo.ultimoContato = agora;
      break;
    }
    case "excluir":
      if (orc.status === "fechado") throw erro(409, "Orçamento convertido em venda não pode ser excluído. Para desfazer, estorne a venda no Caixa.");
      novo.excluidoEm = agora;
      hist("excluído (lixeira)");
      break;
    case "restaurar":
      if (!orc.excluidoEm) throw erro(409, "Orçamento não está na lixeira.");
      delete novo.excluidoEm;
      hist("restaurado da lixeira");
      break;
    case "perdido":
      if (orc.status === "fechado") throw erro(409, "Orçamento já virou venda.");
      if (!MOTIVOS_PERDA.includes(p.motivo) && !String(p.motivo || "").startsWith("Outro")) throw erro(400, "Escolha o motivo da perda.");
      novo.status = "perdido";
      novo.motivoPerda = MOTIVOS_PERDA.includes(p.motivo) ? p.motivo : "Outro";
      if (novo.motivoPerda === "Outro") novo.motivoPerdaTexto = texto(String(p.motivo).replace(/^Outro:?\s*/, ""), 200);
      novo.perdidoEm = agora;
      hist("perdido", { motivo: novo.motivoPerda });
      break;
    case "reabrir": {
      if (orc.status !== "perdido" && orc.status !== "fechado") throw erro(409, "Só orçamento perdido ou fechado sem venda pode ser reaberto.");
      if (orc.status === "fechado" && orc.vendaId) {
        const venda = desembrulhar(await kv.hget(k.lancamentos, String(orc.vendaId)));
        if (venda && !venda.excluido) throw erro(409, `Orçamento virou a venda ${orc.vendaId}. Para reabrir, estorne (exclua) a venda no Caixa antes.`);
        novo.vendaIdAnterior = orc.vendaId;
      }
      novo.status = "aberto";
      for (const c of ["motivoPerda", "motivoPerdaTexto", "perdidoEm", "vendaId", "fechadoEm"]) delete novo[c];
      hist("reaberto");
      break;
    }
    case "fechar":
      if (!ID.test(String(p.vendaId || ""))) throw erro(400, "Venda inválida.");
      if (orc.status === "fechado" && orc.vendaId && orc.vendaId !== String(p.vendaId)) {
        const outra = desembrulhar(await kv.hget(k.lancamentos, String(orc.vendaId)));
        if (outra && !outra.excluido) throw erro(409, `Orçamento já virou a venda ${outra.numero || outra.id}.`);
      }
      novo.status = "fechado";
      novo.vendaId = String(p.vendaId);
      novo.fechadoEm = dataDe(p.hoje);
      hist("fechado", { vendaId: novo.vendaId });
      break;
    case "precos": {
      if (orc.status === "fechado") throw erro(409, "Orçamento já virou venda.");
      conferirVersaoOrcamento(orc, p.versaoBase);
      const valores = valoresOrcamento({ ...p, frete: p.frete ?? orc.frete }); // o frete continua o mesmo
      const hoje = dataDe(p.hoje);
      Object.assign(novo, valores, { validoAte: somarDias(hoje, orc.validadeDias), precosAtualizadosEm: agora,
        editadoEm: agora, editadoPor: autor(quem), versao: Number(orc.versao || 0) + 1 });
      hist("preços atualizados", { de: orc.total, para: valores.total });
      break;
    }
    default:
      throw erro(400, "Ação inválida.");
  }
  await kv.hset(k.orcamentos, { [novo.id]: novo });
  return novo;
}

// Cadastro de clientes (orçamentos e fiado). A chave é o WhatsApp (DDD + número);
// cliente sem WhatsApp (comum no fiado) ganha um código C1, C2… Editar mantém a chave.
// Dados do cliente que saem na via (endereço e documentos). Campo não enviado mantém o que já tinha.
export const CAMPOS_VIA_CLIENTE = { fixo: 20, endereco: 160, bairro: 80, cidade: 80, uf: 20, documento: 20, ie: 20 };
function dadosDaVia(c, atual) {
  const r = {};
  for (const [campo, max] of Object.entries(CAMPOS_VIA_CLIENTE)) {
    r[campo] = c?.[campo] === undefined ? (atual?.[campo] || "") : texto(c[campo], max).trim();
  }
  r.uf = r.uf.toUpperCase() || (atual ? "" : "PR"); // cliente novo: PR (editável no cadastro)
  if (r.uf && !/^[A-Z]{2}$/.test(r.uf)) throw erro(400, "Estado (UF) inválido: use as duas letras, ex. PR.");
  if (r.documento) {
    const d = r.documento.replace(/\D/g, "");
    if (d.length !== 11 && d.length !== 14) throw erro(400, "CPF/CNPJ inválido: o CPF tem 11 números e o CNPJ 14.");
    r.documento = d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  return r;
}

// Outro cliente com o mesmo WhatsApp (só os números) ou o mesmo CPF/CNPJ (só os números). exceto: o próprio, ao editar.
export async function clienteRepetido(kv, k, { telefone, documento }, exceto = null) {
  const tel = String(telefone || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  const doc = String(documento || "").replace(/\D/g, "");
  if (!tel && !doc) return null;
  const todos = Object.values((await kv.hgetall(k.clientes)) || {}).map(desembrulhar).filter(Boolean);
  for (const cli of todos) {
    if (exceto && String(cli.id) === String(exceto)) continue;
    const ct = String(cli.telefone || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
    if (tel && ct && ct === tel) return { cliente: cli, campo: "telefone" };
    if (doc && String(cli.documento || "").replace(/\D/g, "") === doc) return { cliente: cli, campo: "documento" };
  }
  return null;
}

// Dois aparelhos cadastrando o mesmo WhatsApp/CPF ou editando o mesmo cliente: um de cada vez (trava curta)
export const salvarCliente = (kv, k, c, quem = { papel: "dono" }) => {
  const dig = (v) => String(v || "").replace(/\D/g, "");
  return comTrava(kv, k, [c?.id ? `cliid-${c.id}` : null, dig(c?.telefone).length >= 10 ? `clitel-${dig(c.telefone).slice(-11)}` : null,
    dig(c?.documento).length >= 11 ? `clidoc-${dig(c.documento)}` : null], () => salvarClienteSemTrava(kv, k, c, quem));
};
const autorCliente = (quem) => (quem?.papel === "funcionario" ? quem.nome : "Dono");
function conferirVersaoCliente(atual, versaoBase) {
  if (versaoBase === undefined || versaoBase === null || !atual) return;
  if (Number(versaoBase) === Number(atual.versao || 0)) return;
  const hora = new Date(atual.atualizadoEm || Date.now()).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  throw erro(409, `Este cliente foi alterado por ${atual.editadoPor || "outra pessoa"} às ${hora}. Recarregue para ver.`);
}

async function salvarClienteSemTrava(kv, k, c, quem) {
  const nome = texto(c?.nome, 120).trim();
  if (!nome) throw erro(400, "Informe o nome do cliente.");
  const telTexto = String(c?.telefone || "").trim();
  const t = telTexto ? normalizarTelefone(telTexto) : null;
  if (t && !t.ok) throw erro(400, t.erro);
  const agora = new Date().toISOString();
  // Sem duplicado: WhatsApp ou CPF/CNPJ igual ao de outro cliente cadastrado → oferece vincular a ele
  const dup = await clienteRepetido(kv, k, { telefone: t?.digitos, documento: c?.documento }, c?.id);
  if (dup) {
    const e = erro(409, `Já existe ${dup.cliente.nome} com ${dup.campo === "telefone" ? "esse WhatsApp" : "esse CPF/CNPJ"}${dup.cliente.inativo ? " (inativo)" : ""}. Vincule a ele em vez de cadastrar de novo.`);
    e.duplicado = { id: dup.cliente.id, nome: dup.cliente.nome, campo: dup.campo, inativo: Boolean(dup.cliente.inativo) };
    throw e;
  }
  let id;
  if (c?.id) {
    id = String(c.id);
    if (!(await kv.hget(k.clientes, id))) throw erro(404, "Cliente não encontrado.");
  } else if (t && !(await kv.hget(k.clientes, t.digitos))) {
    id = t.digitos;
  } else {
    id = `C${Number(await kv.incr(k.cliSeq))}`;
  }
  const atual = desembrulhar(await kv.hget(k.clientes, id));
  if (c?.id) conferirVersaoCliente(atual, c.versaoBase);
  // Conta corrente: fiado sem vencimento (nunca "atrasado"); alertas opcionais por limite em R$ e/ou dias sem pagar
  const opcional = (v, min, max, nome, inteiro) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max || (inteiro && !Number.isInteger(n))) throw erro(400, `Alerta inválido: ${nome}.`);
    return inteiro ? n : Math.round(n * 100) / 100;
  };
  const limite = opcional(c.alertaLimite, 0.01, 1e7, "limite em R$", false);
  const dias = opcional(c.alertaDias, 1, 3650, "dias sem pagar", true);
  // Prazo para pagar o fiado: null = o padrão (Ajustes › Financeiro); número = outro prazo em dias.
  // "Sem prazo" (acerta quando juntar) é o contaCorrente: sem vencimento, com alerta de limite e dias.
  const prazo = opcional(c.prazoDias, 1, 3650, "prazo para pagar", true);
  const antes = atual ? normalizarCliente(atual) : null;
  const cliente = {
    id, nome, telefone: t ? t.formatado : "",
    obs: texto(c.obs ?? antes?.obs, 500), // observação do atendimento
    obsFiado: texto(c.obsFiado ?? antes?.obsFiado, 500),
    contaCorrente: c.contaCorrente === undefined ? Boolean(atual?.contaCorrente) : c.contaCorrente === true,
    prazoDias: prazo === undefined ? (atual?.prazoDias ?? null) : prazo,
    alertaLimite: limite === undefined ? (atual?.alertaLimite ?? null) : limite,
    alertaDias: dias === undefined ? (atual?.alertaDias ?? null) : dias,
    ...dadosDaVia(c, atual),
    inativo: Boolean(atual?.inativo),
    criadoEm: atual?.criadoEm || agora, atualizadoEm: agora,
    versao: Number(atual?.versao || 0) + 1, editadoPor: autorCliente(quem),
    ...(atual ? {} : { criadoPor: autorCliente(quem) }),
  };
  if (atual?.criadoPor) cliente.criadoPor = atual.criadoPor;
  if (cliente.contaCorrente) cliente.prazoDias = null;
  await kv.hset(k.clientes, { [id]: cliente });
  return cliente;
}

// Cadastro antigo tinha uma observação só (quase sempre sobre o fiado): ela vira a "observação do fiado"
export function normalizarCliente(c) {
  if (!c || "obsFiado" in c) return c;
  return { ...c, obs: "", obsFiado: c.obs || "" };
}

export async function listarClientes(kv, k) {
  return { clientes: Object.values((await kv.hgetall(k.clientes)) || {}).map(desembrulhar).filter(Boolean).map(normalizarCliente).sort((a, b) => a.nome.localeCompare(b.nome)) };
}

// Inativar / reativar: some das buscas do Vender e dos orçamentos; o histórico fica
export async function situacaoCliente(kv, k, id, inativo, quem = { papel: "dono" }) {
  const atual = desembrulhar(await kv.hget(k.clientes, String(id || "")));
  if (!atual) throw erro(404, "Cliente não encontrado.");
  const novo = { ...normalizarCliente(atual), inativo: Boolean(inativo), atualizadoEm: new Date().toISOString(), versao: Number(atual.versao || 0) + 1, editadoPor: autorCliente(quem) };
  await kv.hset(k.clientes, { [novo.id]: novo });
  return novo;
}

// O que acontece ao excluir um cliente para sempre: quanto ele deve, cheques dele na carteira,
// quantas vendas guardam o nome e quantos orçamentos (não convertidos) saem junto
export async function impactoExcluirCliente(kv, k, id, hoje = hojeSP()) {
  const cli = desembrulhar(await kv.hget(k.clientes, String(id || "")));
  if (!cli) throw erro(404, "Cliente não encontrado.");
  const { financeItems } = await lerTudo(kv, k);
  const cfg = desembrulhar(await kv.get(k.configFinanceiro)) || {};
  const r = contasAReceber(financeItems, cfg, hoje, [cli]);
  const deve = r.porCliente.find((c) => c.clienteId === cli.id)?.aberto || 0;
  const cheques = financeItems.filter((l) => String(l.clienteId) === cli.id).flatMap((l) => (l.pagamentos || [])
    .filter((p) => p.forma === "cheque" && !p.cheque?.devolvidoEm && (p.cheque?.compensacao || "") > hoje));
  const chequesValor = Math.round(cheques.reduce((s, p) => s + Number(p.valor || 0) * 100, 0)) / 100;
  const orcs = Object.values((await kv.hgetall(k.orcamentos)) || {}).map(desembrulhar).filter((o) => o && String(o.cliente?.id) === cli.id);
  return {
    cliente: cli, deve, chequesValor,
    vendas: financeItems.filter((l) => String(l.clienteId) === cli.id).length,
    orcamentosApagados: orcs.filter((o) => o.status !== "fechado").length,
    orcamentosConvertidos: orcs.filter((o) => o.status === "fechado").length,
  };
}

// Excluir para sempre (só sem dívida e sem cheque na carteira): apaga o cadastro e os orçamentos não
// convertidos; vendas e recebimentos ficam com o nome em texto ("cliente excluído").
export async function excluirCliente(kv, k, p) {
  if (p?.confirmacao !== "EXCLUIR") throw erro(400, "Digite EXCLUIR para confirmar.");
  const imp = await impactoExcluirCliente(kv, k, p.id);
  if (imp.deve > 0.004) throw erro(409, `Receba ou estorne o saldo de ${brl(imp.deve)} antes de excluir.`);
  if (imp.chequesValor > 0.004) throw erro(409, `${imp.cliente.nome} tem ${brl(imp.chequesValor)} em cheques na carteira. Espere compensar (ou registre a devolução) antes de excluir.`);
  const id = imp.cliente.id;
  const agora = new Date().toISOString();
  const hash = (await kv.hgetall(k.lancamentos)) || {};
  const soltar = {};
  for (const bruto of Object.values(hash)) {
    const l = desembrulhar(bruto);
    if (!l || String(l.clienteId) !== id) continue;
    const { clienteId, ...resto } = l;
    soltar[l.id] = { ...resto, cliente: l.cliente || imp.cliente.nome, clienteExcluido: true, atualizadoEm: agora, versao: Number(l.versao || 0) + 1 };
  }
  if (Object.keys(soltar).length) await kv.hset(k.lancamentos, soltar);
  const orcs = Object.values((await kv.hgetall(k.orcamentos)) || {}).map(desembrulhar).filter((o) => o && String(o.cliente?.id) === id);
  const apagar = orcs.filter((o) => o.status !== "fechado").map((o) => o.id);
  if (apagar.length) await kv.hdel(k.orcamentos, ...apagar);
  const convertidos = {};
  for (const o of orcs.filter((o) => o.status === "fechado")) convertidos[o.id] = { ...o, cliente: { nome: o.cliente.nome, telefone: o.cliente.telefone || "", excluido: true } };
  if (Object.keys(convertidos).length) await kv.hset(k.orcamentos, convertidos);
  await kv.hdel(k.clientes, id);
  return { excluido: id, vendas: Object.keys(soltar).length, orcamentosApagados: apagar.length };
}


// --- Contas e saldos (Fase 2B) ---

const CONTAS_SALDO = ["gaveta", "bradesco", "picpay", "cheques_carteira"];

// Saldos: a abertura fica numa chave; cada conferência (fechar gaveta, extrato) num campo do hash próprio,
// para duas conferências ao mesmo tempo, em aparelhos diferentes, não apagarem uma à outra
async function lerSaldos(kv, k) {
  const s = desembrulhar(await kv.get(k.saldos)) || { abertura: null, conferencias: [], aberturasAnteriores: [] };
  const confs = Object.values((await kv.hgetall(k.conferencias)) || {}).map(desembrulhar).filter(Boolean);
  const todas = [...(s.conferencias || []), ...confs].sort((a, b) => String(a.em).localeCompare(String(b.em)));
  return { ...s, conferencias: todas };
}

// Abertura de saldos: saldo de cada conta no início do dia da troca (extratos e contagem da gaveta)
export async function salvarAbertura(kv, k, a) {
  if (!a || !dataOk(a.data)) throw erro(400, "Informe a data da abertura.");
  const contas = {};
  for (const c of CONTAS_SALDO) {
    const v = Number(a.contas?.[c] ?? 0);
    if (!Number.isFinite(v) || Math.abs(v) > 1e9) throw erro(400, `Saldo inválido: ${c}.`);
    contas[c] = Math.round(v * 100) / 100;
  }
  const atual = desembrulhar(await kv.get(k.saldos)) || { abertura: null, conferencias: [], aberturasAnteriores: [] };
  const nova = { data: a.data, contas, obs: texto(a.obs, 300), em: new Date().toISOString() };
  const salvo = {
    ...atual,
    abertura: nova,
    aberturasAnteriores: [...(atual.aberturasAnteriores || []), ...(atual.abertura ? [atual.abertura] : [])].slice(-20),
  };
  await kv.set(k.saldos, salvo);
  return salvo;
}

// Conferência de saldo (extrato ou contagem da gaveta): guarda informado, calculado e a diferença
export async function registrarConferencia(kv, k, c) {
  if (!c || !CONTAS_SALDO.includes(c.conta)) throw erro(400, "Conta inválida.");
  if (!dataOk(c.data)) throw erro(400, "Data inválida.");
  const informado = Number(c.informado), calculado = Number(c.calculado);
  if (!Number.isFinite(informado) || !Number.isFinite(calculado)) throw erro(400, "Informe o saldo real.");
  const conf = {
    id: `conf-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, data: c.data, conta: c.conta,
    informado: Math.round(informado * 100) / 100, calculado: Math.round(calculado * 100) / 100,
    diferenca: Math.round((informado - calculado) * 100) / 100, obs: texto(c.obs, 300), em: new Date().toISOString(),
  };
  await kv.hset(k.conferencias, { [conf.id]: conf });
  return conf;
}

// Cheques: devolvido (ou desfazer), data de compensação e conta de depósito/saída
async function atualizarChequeSemTrava(kv, k, p) {
  const l = desembrulhar(await kv.hget(k.lancamentos, String(p?.id || "")));
  if (!l || l.excluido) throw erro(404, "Lançamento não encontrado.");
  const novo = { ...l };
  const agora = new Date().toISOString();
  if (p.tipo === "recebido") {
    const i = Number(p.pagamento);
    const pag = Array.isArray(l.pagamentos) ? l.pagamentos[i] : null;
    if (!pag || pag.forma !== "cheque") throw erro(400, "Esse pagamento não é um cheque.");
    const ch = { ...(pag.cheque || {}) };
    if ("devolvidoEm" in p) {
      if (p.devolvidoEm === null) delete ch.devolvidoEm;
      else if (dataOk(p.devolvidoEm) && p.devolvidoEm >= l.competencia) ch.devolvidoEm = p.devolvidoEm;
      else throw erro(400, "Data de devolução inválida (não pode ser antes do recebimento do cheque).");
    }
    // Depositado: só informação (o valor entra na conta na data de compensação / "bom para")
    if ("depositadoEm" in p) {
      if (p.depositadoEm === null) delete ch.depositadoEm;
      else if (dataOk(p.depositadoEm) && p.depositadoEm >= l.competencia) ch.depositadoEm = p.depositadoEm;
      else throw erro(400, "Data do depósito inválida (não pode ser antes do recebimento do cheque).");
    }
    if (p.compensacao !== undefined) {
      if (!dataOk(p.compensacao) || p.compensacao < l.competencia) throw erro(400, "Data de compensação inválida (não pode ser antes do recebimento do cheque).");
      ch.compensacao = p.compensacao;
    }
    if (p.contaDeposito !== undefined) {
      if (!["bradesco", "picpay"].includes(p.contaDeposito)) throw erro(400, "Conta de depósito inválida.");
      ch.contaDeposito = p.contaDeposito;
    }
    novo.pagamentos = l.pagamentos.map((x, n) => (n === i ? { ...x, cheque: ch } : x));
    if (i === 0) Object.assign(novo, { checkDate: ch.compensacao || novo.checkDate });
  } else if (p.tipo === "emitido") {
    if (l.pagoCom !== "cheque_emitido") throw erro(400, "Esse lançamento não é um cheque emitido.");
    const ch = { ...(l.chequeEmitido || {}) };
    if (p.compensacao !== undefined) {
      if (!dataOk(p.compensacao)) throw erro(400, "Data de compensação inválida.");
      ch.compensacao = p.compensacao;
    }
    if (p.conta !== undefined) {
      if (!["bradesco", "picpay"].includes(p.conta)) throw erro(400, "Conta inválida.");
      ch.conta = p.conta;
    }
    novo.chequeEmitido = ch;
    novo.checkDate = ch.compensacao;
  } else {
    throw erro(400, "Tipo de cheque inválido.");
  }
  novo.historicoCheque = [...(l.historicoCheque || []), { em: agora, ...Object.fromEntries(Object.entries(p).filter(([key]) => !["id"].includes(key))) }].slice(-20);
  novo.atualizadoEm = agora;
  novo.versao = Number(l.versao || 0) + 1;
  await kv.hset(k.lancamentos, { [novo.id]: novo });
  return novo;
}
