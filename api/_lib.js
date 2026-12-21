// Arquivos em /api que começam com "_" não viram rota na Vercel: aqui ficam só utilitários.
import { createClient } from "@vercel/kv";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let cliente;

export const hostDe = (u) => {
  if (!u) return "";
  try { return new URL(String(u).includes("://") ? u : "https://" + u).hostname.toLowerCase(); } catch { return ""; }
};

// Qual banco este site usa. Se houver duas configurações apontando para bancos diferentes,
// recusa em vez de adivinhar (uma delas pode ser a da produção).
function configBanco() {
  const kvUrl = process.env.KV_REST_API_URL;
  const upUrl = process.env.UPSTASH_REDIS_REST_URL;
  if (kvUrl && upUrl && hostDe(kvUrl) !== hostDe(upUrl)) {
    throw Object.assign(new Error("Há duas configurações de banco diferentes (KV_REST_API_URL e UPSTASH_REDIS_REST_URL). Remova a que não é deste projeto."), { status: 500 });
  }
  return kvUrl
    ? { url: kvUrl, token: process.env.KV_REST_API_TOKEN }
    : { url: upUrl, token: process.env.UPSTASH_REDIS_REST_TOKEN };
}

export function bancoHost() {
  return hostDe(configBanco().url);
}

// Trava do projeto de testes: BANCO_PRODUCAO_HOST guarda o host do banco de produção.
// Se o banco em uso for esse, nenhuma gravação é feita.
export function gravacaoBloqueada() {
  const prod = hostDe(process.env.BANCO_PRODUCAO_HOST);
  return Boolean(prod) && prod === bancoHost();
}

// Ensaio (preview): copiar o catálogo e os preços da loja para o teste. Só com o prefixo preview:, nunca na
// produção, nem com prefixo forçado (projeto de testes) nem no banco do sistema antigo.
export function podeCopiarDaLoja() {
  return chaves().prefixo === "preview:" && !process.env.KV_PREFIXO && process.env.VERCEL_ENV !== "production" && !gravacaoBloqueada();
}

export function statusBanco() {
  return {
    ambiente: chaves().ambiente,
    prefixo: chaves().prefixo,
    bancoHost: bancoHost(),
    travaConfigurada: Boolean(process.env.BANCO_PRODUCAO_HOST),
    gravacaoBloqueada: gravacaoBloqueada(),
    // "Zerar banco" só aparece no dia da virada: PERMITIR_ZERAR=sim + trava configurada + este banco não é o de produção
    copiarDaLoja: podeCopiarDaLoja(),
    zerarPermitido: process.env.PERMITIR_ZERAR === "sim" && Boolean(process.env.BANCO_PRODUCAO_HOST) && !gravacaoBloqueada(),
  };
}

export function kv() {
  if (!cliente) cliente = createClient(configBanco());
  return cliente;
}

// Produção usa as chaves originais. Preview e desenvolvimento usam o prefixo "preview:",
// para que testes nunca mexam nos dados reais.
// KV_PREFIXO (opcional) força um prefixo em todos os ambientes: usado no projeto de testes,
// para não tocar nos dados reais mesmo se ele for ligado ao banco errado.
export function chaves(ambiente = process.env.VERCEL_ENV, prefixoFixo = process.env.KV_PREFIXO) {
  const p = prefixoFixo || (ambiente === "production" ? "" : "preview:");
  return {
    ambiente: ambiente || "development",
    prefixo: p,
    finance: p + "madeireira_finance",       // lista antiga (não é mais alterada depois da migração)
    acumulado: p + "madeireira_acumulado",
    lancamentos: p + "madeireira_lancamentos", // hash: id -> lançamento
    migrado: p + "madeireira_migrado_v1",
    trava: p + "madeireira_trava_migracao",
    backups: p + "madeireira_backups",       // lista com os nomes das cópias automáticas
    precos: p + "madeireira_precos_venda",   // hash: "<item>|<acabamento>" -> preço
    config: p + "madeireira_config",
    configFinanceiro: p + "madeireira_config_financeiro",
    migradoV2: p + "madeireira_migrado_v2",
    orcamentos: p + "madeireira_orcamentos", // hash: ORC-0001 -> orçamento
    orcSeq: p + "madeireira_orc_seq",        // contador do número sequencial
    clientes: p + "madeireira_clientes",     // hash: telefone (DDD+número) ou C1, C2… -> cliente
    cliSeq: p + "madeireira_cli_seq",        // contador dos clientes sem WhatsApp (C1, C2…)
    vendaSeq: p + "madeireira_venda_seq",    // contador do número curto das vendas (V-0001…)
    saldos: p + "madeireira_saldos",         // abertura de saldos (e conferências antigas)
    conferencias: p + "madeireira_conferencias", // hash: id -> conferência (fechar gaveta, extrato)
    funcionarios: p + "madeireira_funcionarios", // hash: id -> funcionário (nome, PIN guardado só como resumo, ativo)
    estoque: p + "madeireira_estoque",       // hash: id -> contagem ou entrada de madeira (peças por seção e comprimento)
    sessao: (resumo) => `${p}madeireira_sessao:${resumo}`, // sessão do funcionário (vale até a meia-noite)
  };
}

// Custos ficam em data/custos.json, incluído nas funções pelo vercel.json (e bloqueado para acesso direto).
let custosCache;
export function lerCustos() {
  if (!custosCache) custosCache = JSON.parse(readFileSync(join(process.cwd(), "data", "custos.json"), "utf8"));
  return custosCache;
}

export function senhaConfere(recebida, esperada) {
  if (typeof recebida !== "string" || typeof esperada !== "string" || !esperada) return false;
  const a = createHash("sha256").update(recebida).digest();
  const b = createHash("sha256").update(esperada).digest();
  return timingSafeEqual(a, b);
}

// Devolve true se pode seguir; senão já respondeu o erro.
// Limite de tentativas de senha: depois de 10 senhas erradas do mesmo endereço em 15 minutos, espera
const LIMITE_ERROS = 10, JANELA_MS = 15 * 60 * 1000;
const chaveErros = (request, tipo = "senha") => `${chaves().prefixo}madeireira_${tipo}_erros:${String(request.headers["x-forwarded-for"] || request.socket?.remoteAddress || "?").split(",")[0].trim()}`;
export async function errosDeSenha(request, tipo = "senha") {
  try {
    const r = await kv().get(chaveErros(request, tipo));
    const e = typeof r === "string" ? JSON.parse(r) : r;
    return e && Date.now() - e.desde < JANELA_MS ? e : null;
  } catch { return null; } // sem banco: não bloqueia por isso
}
export async function anotarErroDeSenha(request, atual, tipo = "senha") {
  try { await kv().set(chaveErros(request, tipo), JSON.stringify({ n: (atual?.n || 0) + 1, desde: atual?.desde || Date.now() })); } catch { /* sem banco */ }
}
export const LIMITE_TENTATIVAS = { n: LIMITE_ERROS, janelaMs: JANELA_MS };

// Sessão do funcionário (cabeçalho x-sessao): o código aleatório da entrada por PIN. No banco fica só o resumo
// dele, com o funcionário e a validade (meia-noite). Funcionário desativado perde a sessão na hora.
export const resumoSessao = (token) => createHash("sha256").update(String(token)).digest("hex");
async function sessaoDoFuncionario(token) {
  if (typeof token !== "string" || token.length < 20) return null;
  const k = chaves();
  const bruto = await kv().get(k.sessao(resumoSessao(token)));
  const s = typeof bruto === "string" ? JSON.parse(bruto) : bruto;
  if (!s || !(Date.parse(s.expira) > Date.now())) return null;
  const fBruto = await kv().hget(k.funcionarios, String(s.funcionarioId));
  const f = typeof fBruto === "string" ? JSON.parse(fBruto) : fBruto;
  if (!f || !f.ativo) return null;
  return { papel: "funcionario", id: f.id, nome: f.nome };
}

/**
 * Confere quem chama e devolve { papel: "dono" } ou { papel: "funcionario", id, nome }; se não puder, já respondeu
 * o erro e devolve false. O dono entra com a senha (x-senha); o funcionário com a sessão do PIN (x-sessao).
 * permiteFuncionario: a rota aceita funcionário (as outras respondem 403 para ele).
 */
export async function autorizar(request, response, { permiteFuncionario = false } = {}) {
  try {
    configBanco();
  } catch (e) {
    response.status(500).json({ error: e.message });
    return false;
  }
  const esperada = process.env.SENHA_APP;
  if (!esperada) {
    response.status(500).json({ error: "SENHA_APP não configurada na Vercel." });
    return false;
  }
  // Funcionário: só a sessão do PIN; a senha do dono não é aceita junto
  if (request.headers["x-sessao"] && !request.headers["x-senha"]) {
    const quem = await sessaoDoFuncionario(request.headers["x-sessao"]);
    if (!quem) { response.status(401).json({ error: "Sessão encerrada. Entre de novo com o seu PIN.", sessao: true }); return false; }
    if (!permiteFuncionario) { response.status(403).json({ error: "Só o dono pode fazer isso." }); return false; }
    if (request.method !== "GET" && gravacaoBloqueada()) {
      response.status(423).json({ error: `Gravação bloqueada: este site está ligado ao banco de PRODUÇÃO (${bancoHost()}).` });
      return false;
    }
    return quem;
  }
  const erros = await errosDeSenha(request);
  if (erros && erros.n >= LIMITE_ERROS) {
    const min = Math.max(1, Math.ceil((JANELA_MS - (Date.now() - erros.desde)) / 60000));
    response.status(429).json({ error: `Muitas tentativas de senha erradas. Espere ${min} minuto(s) e tente de novo.` });
    return false;
  }
  if (!senhaConfere(request.headers["x-senha"], esperada)) {
    await anotarErroDeSenha(request, erros);
    response.status(401).json({ error: "Senha inválida." });
    return false;
  }
  if (request.method !== "GET" && gravacaoBloqueada()) {
    response.status(423).json({ error: `Gravação bloqueada: este site está ligado ao banco de PRODUÇÃO (${bancoHost()}). Confira as variáveis do banco neste projeto.` });
    return false;
  }
  return { papel: "dono" };
}

export function responderErro(response, error) {
  const status = error.status || 500;
  response.status(status).json({ error: error.message, ...(error.duplicado ? { duplicado: error.duplicado } : {}), ...(error.dados || {}) });
}
