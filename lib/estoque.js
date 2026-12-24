// Estoque de madeira em m³ e o fechamento do mês (funções puras: navegador e Node).
//
// - Contagem: a planilha de estoque (uma aba por grupo de madeira; colunas = seção em cm, linhas = comprimento em m,
//   células = peças). Vale como o estoque daquela madeira no FIM do dia da contagem.
// - Entrada: madeira que chegou (compra), com as mesmas medidas da planilha.
// - Saída: os itens das vendas (Vender e Caixa › Lançar com itens). Medidas em polegadas: 1" = 2,5 cm (o padrão
//   das madeireiras e o mesmo da planilha: 2,5 / 5 / 7,5 cm).
// - Fechamento do mês: m³ vendido de cada madeira (com ou sem estoque, ex.: Pinus) e as despesas conta por conta.
import { contaPorId, grupoPorId, GRUPOS, naturezaDaConta } from "./planoContas.js";

export const POLEGADA_CM = 2.5;
export const ESPESSURA_BEIRAL_CM = 2; // beiral: só a largura vem na medida (13, 19, 23, 29 cm); a planilha usa 2 cm

const arred = (v, casas = 4) => Math.round(v * 10 ** casas) / 10 ** casas;
export const m3De = (espCm, largCm, comprimentoM, pecas) => (espCm / 100) * (largCm / 100) * comprimentoM * pecas;

// ---------- Nomes das madeiras ----------

const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Chave para comparar nomes: "CAMBARÁ" = "Cambará" = "cambara". */
export const chaveMadeira = (nome) => semAcento(nome).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const GRAFIAS = { jequetiba: "Jequitibá", jequitiba: "Jequitibá", cambara: "Cambará", itauba: "Itaúba", cedro: "Cedro", pinus: "Pinus",
  garapeira: "Garapeira", embira: "Embira", quaruba: "Quaruba", eucalipto: "Eucalipto", angelim: "Angelim", "cedro angelim": "Cedro-Angelim" };
/** "CAMBARÁ" -> "Cambará"; "JEQUETIBÁ" -> "Jequitibá" (grafia do catálogo); outras: primeira letra maiúscula. */
export function nomeMadeira(bruto) {
  const k = chaveMadeira(bruto);
  if (GRAFIAS[k]) return GRAFIAS[k];
  const t = String(bruto || "").trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Tipo de produto no começo do nome da aba; o resto é a madeira ("VIGAS-PRANCHAS ITAÚBA 4CM" -> Itaúba)
const TIPOS_DE_ABA = ["SARRAFO-RIPAS-TÁBUAS", "VIGAS-PRANCHAS", "RIPAS APLAINADAS", "RIPAS-TÁBUAS", "TÁBUAS", "BEIRAL", "RIPAS", "SARRAFOS", "VIGAS", "PRANCHAS"];
export function madeiraDaAba(nomeAba) {
  let resto = String(nomeAba || "").trim();
  const tipo = TIPOS_DE_ABA.find((t) => semAcento(resto).toUpperCase().startsWith(semAcento(t)));
  if (tipo) resto = resto.slice(tipo.length).trim();
  resto = resto.replace(/\b\d+([.,]\d+)?\s*CM\b/gi, "").trim(); // "ITAÚBA 4CM": a espessura não é nome
  return nomeMadeira(resto || nomeAba);
}

// Material do catálogo -> madeira do estoque (Cedro Mesclado e Vermelho são o mesmo Cedro no pátio)
export const MADEIRA_DO_MATERIAL = {
  CEDRO_MESCLADO: "Cedro", CEDRO_VERMELHO: "Cedro", CAMBARA: "Cambará", ITAUBA: "Itaúba", JEQUITIBA: "Jequitibá",
  EUCALIPTO: "Eucalipto", PINUS: "Pinus", EUCALIPTO_ROLICO: "Eucalipto roliço", BEIRAL_CEDRO: "Cedro", BEIRAL_PINUS: "Pinus",
};

// ---------- Planilha de contagem ----------

const numero = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
const celula = (linhas, r, c) => (linhas[r] ? linhas[r][c] : undefined);
const textoCel = (v) => String(v ?? "").trim().toUpperCase();

// Data da planilha: número de série do Excel (46371 = 17/12/2026) ou texto dd/mm/aaaa
export function dataDaPlanilha(v) {
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const m = String(v ?? "").match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/**
 * Lê uma aba da planilha de estoque (linhas = matriz de células, como o SheetJS devolve com header: 1).
 * Procura a linha "CM" (espessuras; a de baixo são as larguras) e a linha "LINEAR" (fim das quantidades).
 * Cada coluna marcada "EXP" traz os comprimentos das colunas à direita dela.
 * Devolve { aba, madeira, produto, data, itens: [{ esp, larg, comp, pecas }], m3, pecas, m3Planilha } ou null.
 */
export function lerAbaDeEstoque(nomeAba, linhas) {
  if (!Array.isArray(linhas)) return null;
  const rCm = linhas.findIndex((l) => Array.isArray(l) && textoCel(l[0]) === "CM");
  if (rCm < 0) return null;
  let rFim = linhas.findIndex((l, r) => r > rCm && Array.isArray(l) && l.some((v) => textoCel(v) === "LINEAR"));
  if (rFim < 0) rFim = linhas.length;
  const largura = Math.max(...linhas.slice(rCm, rFim).map((l) => (Array.isArray(l) ? l.length : 0)));
  const itens = [];
  let colComp = null;
  for (let c = 1; c < largura; c++) {
    if (textoCel(celula(linhas, rCm, c)) === "EXP") { colComp = c; continue; }
    const esp = numero(celula(linhas, rCm, c)), larg = numero(celula(linhas, rCm + 1, c));
    if (colComp == null || !(esp > 0) || !(larg > 0)) continue;
    for (let r = rCm + 2; r < rFim; r++) {
      const comp = numero(celula(linhas, r, colComp)), pecas = numero(celula(linhas, r, c));
      if (comp > 0 && comp < 20 && pecas > 0) itens.push({ esp, larg, comp, pecas: Math.round(pecas) });
    }
  }
  // Total que a própria planilha calculou (para conferir)
  let m3Planilha = null;
  for (const l of linhas) {
    if (!Array.isArray(l)) continue;
    const i = l.findIndex((v) => textoCel(v).startsWith("TOTAL M3") || textoCel(v).startsWith("TOTAL M³"));
    if (i >= 0) { m3Planilha = l.slice(i + 1).map(numero).find((v) => v != null) ?? null; break; }
  }
  // Data: a célula numérica depois de "DATA:"
  let data = null;
  for (const l of linhas.slice(0, rCm)) {
    if (!Array.isArray(l)) continue;
    const i = l.findIndex((v) => textoCel(v).startsWith("DATA"));
    if (i >= 0) { data = l.slice(i + 1).map(dataDaPlanilha).find(Boolean) || null; if (data) break; }
  }
  const produto = String((linhas[rCm - 1] || []).find((v) => String(v ?? "").trim()) ?? "").trim();
  const m3 = itens.reduce((s, i) => s + m3De(i.esp, i.larg, i.comp, i.pecas), 0);
  return { aba: String(nomeAba), madeira: madeiraDaAba(nomeAba), produto, data, itens, m3: arred(m3), pecas: itens.reduce((s, i) => s + i.pecas, 0), m3Planilha: m3Planilha == null ? null : arred(m3Planilha) };
}

/** Lê a planilha inteira: [{ nome, linhas }] -> { data, abas, itens (com madeira e produto), m3, pecas, avisos }. */
export function lerPlanilhaDeEstoque(abas) {
  const lidas = [], avisos = [];
  for (const a of abas || []) {
    const r = lerAbaDeEstoque(a.nome, a.linhas);
    if (!r) { avisos.push(`Aba "${a.nome}" não tem o formato da planilha de estoque e ficou de fora.`); continue; }
    if (r.m3Planilha != null && Math.abs(r.m3Planilha - r.m3) > 0.001) avisos.push(`Aba "${a.nome}": a soma deu ${r.m3.toFixed(3)} m³ e a planilha diz ${r.m3Planilha.toFixed(3)} m³. Confira.`);
    lidas.push(r);
  }
  const datas = [...new Set(lidas.map((r) => r.data).filter(Boolean))].sort();
  if (datas.length > 1) avisos.push(`As abas têm datas diferentes (${datas.join(", ")}). Vale a mais recente.`);
  const itens = lidas.flatMap((r) => r.itens.map((i) => ({ madeira: r.madeira, produto: r.produto || r.aba, ...i })));
  return {
    data: datas[datas.length - 1] || null,
    abas: lidas.map(({ itens: _i, ...resto }) => ({ ...resto, linhas: _i.length })),
    itens,
    m3: arred(lidas.reduce((s, r) => s + r.m3, 0)),
    pecas: lidas.reduce((s, r) => s + r.pecas, 0),
    avisos,
  };
}

// ---------- Registros de estoque (contagem e entrada) ----------

export const TIPOS_REGISTRO = { contagem: "Contagem", entrada: "Entrada (compra)" };

/** Item de contagem ou entrada, conferido (mesma regra no servidor e na tela). */
export function itemDeEstoqueValido(i) {
  const madeira = nomeMadeira(String(i?.madeira || "").slice(0, 40));
  const esp = Number(i?.esp), larg = Number(i?.larg), comp = Number(i?.comp), pecas = Number(i?.pecas);
  if (!chaveMadeira(madeira)) throw new Error("Informe a madeira.");
  if (!(esp > 0 && esp <= 60) || !(larg > 0 && larg <= 120)) throw new Error(`Seção inválida em ${madeira}: espessura e largura em cm.`);
  if (!(comp > 0 && comp <= 20)) throw new Error(`Comprimento inválido em ${madeira} (em metros, ex.: 3,5).`);
  if (!(pecas > 0 && Number.isInteger(pecas) && pecas <= 100000)) throw new Error(`Quantidade de peças inválida em ${madeira}.`);
  return { madeira, produto: String(i?.produto || "").slice(0, 80), esp: arred(esp, 2), larg: arred(larg, 2), comp: arred(comp, 2), pecas };
}

// ---------- O que cada item vendido tira do estoque ----------

const dimensoes = (dim) => String(dim || "").split("x").map((p) => Number(String(p).replace(",", ".")));

/**
 * Item gravado na venda -> { madeira, esp, larg, metros, pecas, m3 } (madeira com medida) ou
 * { outro: true, material, quantidade, unidade } (produto sem volume: chapa, m², porta, prego...) ou null.
 */
export function medidaDoItemVendido(item, nomesMateriais = {}) {
  const [material = "", dim = ""] = String(item?.itemId || "").split("|");
  const madeira = MADEIRA_DO_MATERIAL[material];
  const qtd = Number(item?.quantidade) || 0;
  const cobrada = Number(item?.quantidadeCobrada) || 0;
  if (madeira && material === "PINUS") {
    const [e, l, c] = dimensoes(dim);
    const pecas = qtd || cobrada;
    if (e > 0 && l > 0 && c > 0 && pecas > 0) {
      const esp = e * POLEGADA_CM, larg = l * POLEGADA_CM;
      return { madeira, esp, larg, metros: arred(pecas * c, 3), pecas, m3: m3De(esp, larg, c, pecas) };
    }
  } else if (madeira && material === "EUCALIPTO_ROLICO") {
    // "11a13x2.50": diâmetro de 11 a 13 cm (usa a média), 2,50 m
    const m = dim.match(/^(\d+(?:\.\d+)?)a(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/);
    const pecas = qtd || cobrada;
    if (m && pecas > 0) {
      const diam = (Number(m[1]) + Number(m[2])) / 2, c = Number(m[3]);
      return { madeira, esp: null, larg: null, diametro: `${m[1]} a ${m[2]}`, metros: arred(pecas * c, 3), pecas, m3: Math.PI * (diam / 200) ** 2 * c * pecas };
    }
  } else if (madeira && material.startsWith("BEIRAL_")) {
    const larg = Number(String(dim).replace("cm", ""));
    const metros = cobrada || qtd * (Number(item?.comprimento) || 0);
    if (larg > 0 && metros > 0) return { madeira, esp: ESPESSURA_BEIRAL_CM, larg, metros: arred(metros, 3), pecas: qtd || null, m3: m3De(ESPESSURA_BEIRAL_CM, larg, metros, 1) };
  } else if (madeira) {
    // Madeira por metro linear, medida em polegadas: "2x4" = 5 × 10 cm; "1.5x3" = 3,75 × 7,5 cm
    const [e, l] = dimensoes(dim);
    const metros = cobrada || qtd * (Number(item?.comprimento) || 0);
    if (e > 0 && l > 0 && metros > 0) {
      const esp = e * POLEGADA_CM, larg = l * POLEGADA_CM;
      return { madeira, esp, larg, metros: arred(metros, 3), pecas: qtd || null, m3: m3De(esp, larg, metros, 1) };
    }
  }
  if (!material) return null;
  return { outro: true, material: nomesMateriais[material] || material, quantidade: qtd || cobrada, unidade: String(item?.unidade || "") };
}

/** Vendas válidas (não estornadas) com a data. */
const vendasDe = (lancamentos) => (lancamentos || []).filter((l) => l && l.v === 2 && !l.excluido && l.conta === "venda_produtos" && l.competencia);

const chaveSecao = (madeira, esp, larg) => `${chaveMadeira(madeira)}|${arred(esp, 2)}x${arred(larg, 2)}`;
const rotuloSecao = (esp, larg) => `${String(arred(esp, 2)).replace(".", ",")} × ${String(arred(larg, 2)).replace(".", ",")} cm`;

// ---------- Panorama do estoque ----------

/**
 * Panorama do período [de, ate] (datas AAAA-MM-DD): para cada madeira (e cada seção) o estoque no início,
 * as entradas, as vendas, o ajuste das contagens feitas no período e o estoque no fim, em m³ e metros lineares.
 * Regras:
 * - a contagem vale no fim do dia dela e substitui o estoque das madeiras que ela traz (inclusive as zeradas);
 * - madeira vendida sem contagem (ex.: Pinus) aparece com estoque negativo: é o vendido desde o começo;
 * - vendas sem itens (só o valor) não têm medida: vêm em avisos, com quantidade e R$.
 */
export function panoramaDoEstoque(registros, lancamentos, { de, ate, nomesMateriais = {} } = {}) {
  // Só o que aconteceu até o fim do período (contagem ou entrada depois dele não vale para ele)
  const regs = (registros || []).filter((r) => r && !r.excluido && r.data && Array.isArray(r.itens) && (!ate || r.data <= ate));
  // Eventos do dia: entradas e vendas durante o dia; a contagem por último (fim do dia)
  const eventos = [];
  for (const r of regs) eventos.push({ data: r.data, ordem: r.tipo === "contagem" ? 2 : 0, tipo: r.tipo, registro: r });
  const avisos = { vendasSemItens: { n: 0, valor: 0 }, outrosProdutos: {} };
  for (const v of vendasDe(lancamentos)) {
    if (ate && v.competencia > ate) continue;
    const itens = Array.isArray(v.itens) ? v.itens : [];
    const noPeriodo = (!de || v.competencia >= de);
    if (!itens.length) {
      if (noPeriodo) { avisos.vendasSemItens.n++; avisos.vendasSemItens.valor += Number(v.value) || 0; }
      continue;
    }
    const saidas = [];
    for (const it of itens) {
      const m = medidaDoItemVendido(it, nomesMateriais);
      if (!m) continue;
      if (m.outro) {
        if (noPeriodo) {
          const o = (avisos.outrosProdutos[m.material] ||= { material: m.material, quantidade: 0, unidade: m.unidade });
          o.quantidade += m.quantidade;
        }
        continue;
      }
      saidas.push(m);
    }
    if (saidas.length) eventos.push({ data: v.competencia, ordem: 1, tipo: "venda", saidas });
  }
  eventos.sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem);

  const estado = new Map(); // chaveSecao -> { madeira, esp, larg, rotulo, m3, metros }
  const porMadeira = new Map(); // chaveMadeira -> linha do panorama
  const linhaMadeira = (nome) => {
    const k = chaveMadeira(nome);
    if (!porMadeira.has(k)) porMadeira.set(k, { madeira: nome, inicio: 0, entradas: 0, vendas: 0, ajustes: 0, contagemInicial: 0, fim: 0, metrosVendidos: 0, contada: false, conhecidaInicio: false, ultimaContagem: null, secoes: new Map() });
    return porMadeira.get(k);
  };
  const secao = (madeira, esp, larg, rotulo) => {
    const k = esp == null ? `${chaveMadeira(madeira)}|${rotulo}` : chaveSecao(madeira, esp, larg);
    if (!estado.has(k)) estado.set(k, { k, madeira, esp, larg, rotulo: rotulo || rotuloSecao(esp, larg), m3: 0, metros: 0 });
    return estado.get(k);
  };
  const mov = (linha, s) => {
    if (!linha.secoes.has(s.k)) linha.secoes.set(s.k, { rotulo: s.rotulo, esp: s.esp, larg: s.larg, inicio: 0, entradas: 0, vendas: 0, ajustes: 0, contagemInicial: 0, fim: 0, metrosFim: 0 });
    return linha.secoes.get(s.k);
  };
  // Madeiras já contadas alguma vez (até o ponto da leitura): só delas o estoque é conhecido
  const conhecida = new Set();
  // Venda em polegadas (2x4" = 5 × 10 cm) desconta da seção contada mais parecida (a planilha usa a medida real,
  // ex.: 4,5 × 9,5 cm), dentro de 1 cm na espessura e 1,5 cm na largura
  const secaoDaVenda = (m) => {
    if (m.esp == null) return secao(m.madeira, null, null, `Ø ${m.diametro} cm`);
    const exata = chaveSecao(m.madeira, m.esp, m.larg);
    if (estado.has(exata)) return estado.get(exata);
    const km = chaveMadeira(m.madeira);
    let melhor = null, dist = Infinity;
    for (const s of estado.values()) {
      if (s.esp == null || chaveMadeira(s.madeira) !== km) continue;
      const de = Math.abs(s.esp - m.esp), dl = Math.abs(s.larg - m.larg);
      if (de <= 1 && dl <= 1.5 && de + dl < dist) { melhor = s; dist = de + dl; }
    }
    return melhor || secao(m.madeira, m.esp, m.larg);
  };
  let inicioFeito = false;
  const fecharInicio = () => {
    if (inicioFeito) return;
    inicioFeito = true;
    for (const s of estado.values()) {
      const l = linhaMadeira(s.madeira);
      l.inicio += s.m3;
      mov(l, s).inicio += s.m3;
    }
    for (const k of conhecida) { const l = porMadeira.get(k); if (l) l.conhecidaInicio = true; }
    inicioConhecidas = new Set(conhecida);
  };
  let inicioConhecidas = new Set();
  let ultimaContagem = null;
  for (const ev of eventos) {
    const noPeriodo = !de || ev.data >= de;
    if (noPeriodo) fecharInicio();
    if (ev.tipo === "venda") {
      for (const m of ev.saidas) {
        const s = secaoDaVenda(m);
        s.m3 -= m.m3; s.metros -= m.metros;
        if (noPeriodo) { const l = linhaMadeira(m.madeira); l.vendas += m.m3; l.metrosVendidos += m.metros; mov(l, s).vendas += m.m3; }
      }
    } else if (ev.tipo === "entrada") {
      for (const i of ev.registro.itens) {
        const s = secao(i.madeira, i.esp, i.larg);
        const v = m3De(i.esp, i.larg, i.comp, i.pecas);
        s.m3 += v; s.metros += i.comp * i.pecas;
        if (noPeriodo) { const l = linhaMadeira(i.madeira); l.entradas += v; mov(l, s).entradas += v; }
      }
    } else if (ev.tipo === "contagem") {
      // Substitui o estoque das madeiras da contagem (as seções que não vieram ficam zeradas).
      // Aba vazia NÃO zera a madeira: fica "sem contagem" (ex.: Pinus ainda não contado). Zerada de propósito: zeradas.
      const contadas = new Set(ev.registro.itens.map((i) => chaveMadeira(i.madeira)).concat((ev.registro.zeradas || []).map(chaveMadeira)));
      const novo = new Map();
      for (const i of ev.registro.itens) {
        const k = chaveSecao(i.madeira, i.esp, i.larg);
        const n = novo.get(k) || { k, madeira: i.madeira, esp: i.esp, larg: i.larg, rotulo: rotuloSecao(i.esp, i.larg), m3: 0, metros: 0 };
        n.m3 += m3De(i.esp, i.larg, i.comp, i.pecas); n.metros += i.comp * i.pecas;
        novo.set(k, n);
      }
      const chavesAfetadas = new Set([...[...estado.values()].filter((s) => contadas.has(chaveMadeira(s.madeira))).map((s) => s.k), ...novo.keys()]);
      for (const k of chavesAfetadas) {
        const antes = estado.get(k);
        const depois = novo.get(k) || { ...antes, m3: 0, metros: 0 };
        if (noPeriodo) {
          const l = linhaMadeira(depois.madeira);
          const d = depois.m3 - (antes ? antes.m3 : 0);
          // Primeira contagem da madeira: é o ponto de partida, não um "ajuste"
          const campo = conhecida.has(chaveMadeira(depois.madeira)) ? "ajustes" : "contagemInicial";
          l[campo] += d;
          mov(l, depois)[campo] += d;
        }
        estado.set(k, depois);
      }
      for (const k of contadas) { const l = linhaMadeira(nomeDaChave(ev.registro, k)); l.contada = true; l.ultimaContagem = ev.data; conhecida.add(k); }
      ultimaContagem = ev.data;
    }
  }
  fecharInicio();
  // Fim = estado atual
  for (const s of estado.values()) {
    const l = linhaMadeira(s.madeira);
    l.fim += s.m3;
    const sec = mov(l, s);
    sec.fim += s.m3; sec.metrosFim += s.metros;
  }
  // conhecida: a madeira já foi contada até o fim do período (sem contagem, o estoque dela não é conhecido: "—")
  const madeiras = [...porMadeira.values()].map((l) => ({
    madeira: l.madeira,
    contada: l.contada,
    conhecida: conhecida.has(chaveMadeira(l.madeira)),
    conhecidaInicio: inicioConhecidas.has(chaveMadeira(l.madeira)),
    ultimaContagem: l.ultimaContagem,
    inicio: arred(l.inicio), entradas: arred(l.entradas), vendas: arred(l.vendas), ajustes: arred(l.ajustes), contagemInicial: arred(l.contagemInicial), fim: arred(l.fim),
    metrosVendidos: arred(l.metrosVendidos, 2),
    secoes: [...l.secoes.values()]
      .map((s) => ({ ...s, inicio: arred(s.inicio), entradas: arred(s.entradas), vendas: arred(s.vendas), ajustes: arred(s.ajustes), contagemInicial: arred(s.contagemInicial), fim: arred(s.fim), metrosFim: arred(s.metrosFim, 2) }))
      .filter((s) => s.inicio || s.entradas || s.vendas || s.ajustes || s.contagemInicial || s.fim)
      .sort((a, b) => (a.esp ?? 0) - (b.esp ?? 0) || (a.larg ?? 0) - (b.larg ?? 0) || a.rotulo.localeCompare(b.rotulo)),
  })).filter((l) => l.inicio || l.entradas || l.vendas || l.ajustes || l.contagemInicial || l.fim || l.contada)
    .sort((a, b) => a.madeira.localeCompare(b.madeira, "pt-BR"));
  const soma = (campo, filtro = () => true) => arred(madeiras.filter(filtro).reduce((s, l) => s + l[campo], 0));
  return {
    de: de || null, ate: ate || null, ultimaContagem,
    madeiras,
    // Estoque (início e fim) só das madeiras já contadas; vendas e entradas de todas
    totais: { inicio: soma("inicio", (l) => l.conhecidaInicio), entradas: soma("entradas"), vendas: soma("vendas"), ajustes: soma("ajustes"), contagemInicial: soma("contagemInicial"),
      fim: soma("fim", (l) => l.conhecida), semContagem: madeiras.filter((l) => !l.conhecida).map((l) => l.madeira) },
    avisos: {
      vendasSemItens: { n: avisos.vendasSemItens.n, valor: Math.round(avisos.vendasSemItens.valor * 100) / 100 },
      outrosProdutos: Object.values(avisos.outrosProdutos).map((o) => ({ ...o, quantidade: arred(o.quantidade, 2) })).sort((a, b) => a.material.localeCompare(b.material, "pt-BR")),
    },
  };
}
function nomeDaChave(registro, k) {
  const achado = registro.itens.find((i) => chaveMadeira(i.madeira) === k) || (registro.madeiras || []).map((m) => ({ madeira: m })).find((i) => chaveMadeira(i.madeira) === k);
  return achado ? achado.madeira : k;
}

// ---------- Fechamento do mês ----------

// Contas de saída que não são despesa paga: o CMV (custo do que foi vendido) sai pelo m³ e pelo DRE
const FORA_DAS_DESPESAS = new Set(["cmv"]);

/**
 * Fechamento do mês (AAAA-MM): vendas (quantidade e total), m³ vendido de cada madeira, outros produtos vendidos,
 * vendas sem itens e as saídas do mês conta por conta (Combustível, Salários, Energia...), na ordem do plano de
 * contas, sem juntar em grupos. Compras de madeira, investimentos e retiradas vêm à parte (não são despesa do mês).
 */
export function fechamentoDoMes(lancamentos, mes, opcoes = {}) {
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  return { ...fechamentoDoPeriodo(lancamentos, `${mes}-01`, ultimo, opcoes), mes };
}

/** O mesmo resumo para qualquer período [de, ate] (dia, período ou mês), pela data de competência. */
export function fechamentoDoPeriodo(lancamentos, de, ate, { nomesMateriais = {} } = {}) {
  const mes = String(de).slice(0, 7);
  const doMes = (lancamentos || []).filter((l) => l && l.v === 2 && !l.excluido && String(l.competencia || "") >= de && String(l.competencia || "") <= ate);
  const vendas = doMes.filter((l) => l.conta === "venda_produtos");
  const m3 = new Map(), outros = new Map();
  let semItens = 0, semItensValor = 0;
  for (const v of vendas) {
    const itens = Array.isArray(v.itens) ? v.itens : [];
    if (!itens.length) { semItens++; semItensValor += Number(v.value) || 0; continue; }
    for (const it of itens) {
      const m = medidaDoItemVendido(it, nomesMateriais);
      if (!m) continue;
      if (m.outro) {
        const o = outros.get(m.material) || { material: m.material, quantidade: 0, unidade: m.unidade };
        o.quantidade += m.quantidade;
        outros.set(m.material, o);
        continue;
      }
      const k = chaveMadeira(m.madeira);
      const l = m3.get(k) || { madeira: m.madeira, m3: 0, metros: 0, pecas: 0, secoes: new Map() };
      l.m3 += m.m3; l.metros += m.metros; l.pecas += m.pecas || 0;
      const rot = m.esp == null ? `Ø ${m.diametro} cm` : rotuloSecao(m.esp, m.larg);
      const s = l.secoes.get(rot) || { rotulo: rot, m3: 0, metros: 0, pecas: 0 };
      s.m3 += m.m3; s.metros += m.metros; s.pecas += m.pecas || 0;
      l.secoes.set(rot, s);
      m3.set(k, l);
    }
  }
  const madeiras = [...m3.values()].map((l) => ({
    madeira: l.madeira, m3: arred(l.m3), metros: arred(l.metros, 2), pecas: l.pecas,
    secoes: [...l.secoes.values()].map((s) => ({ ...s, m3: arred(s.m3), metros: arred(s.metros, 2) })).sort((a, b) => b.m3 - a.m3),
  })).sort((a, b) => b.m3 - a.m3);

  // Saídas conta por conta
  const porConta = new Map();
  for (const l of doMes) {
    const c = contaPorId[l.conta];
    if (!c || naturezaDaConta(l.conta) !== "saida" || FORA_DAS_DESPESAS.has(l.conta)) continue;
    const g = grupoPorId[c.grupo];
    const linha = porConta.get(c.id) || { conta: c.id, nome: c.nome, grupo: g.id, grupoNome: g.nome, total: 0, lancamentos: 0, descricoes: new Map() };
    const valor = Number(l.value) || 0;
    linha.total += valor; linha.lancamentos++;
    // "Outros" e "a classificar": o que foi (lanche, portão...) aparece por descrição
    if (c.pedeDescricao || c.grupo === "classificar") {
      const d = String(l.description || l.descricao || "sem descrição").trim().slice(0, 60) || "sem descrição";
      linha.descricoes.set(d, (linha.descricoes.get(d) || 0) + valor);
    }
    porConta.set(c.id, linha);
  }
  const ordemGrupo = Object.fromEntries(GRUPOS.map((g, i) => [g.id, i]));
  const ordemConta = Object.fromEntries(Object.keys(contaPorId).map((id, i) => [id, i]));
  const contas = [...porConta.values()]
    .map((l) => ({ ...l, total: Math.round(l.total * 100) / 100, descricoes: [...l.descricoes].map(([descricao, total]) => ({ descricao, total: Math.round(total * 100) / 100 })).sort((a, b) => b.total - a.total) }))
    .sort((a, b) => ordemGrupo[a.grupo] - ordemGrupo[b.grupo] || ordemConta[a.conta] - ordemConta[b.conta]);
  const FORA_DO_RESULTADO = new Set(["compras", "investimentos", "socios"]);
  const despesas = contas.filter((c) => !FORA_DO_RESULTADO.has(c.grupo));
  const aParte = contas.filter((c) => FORA_DO_RESULTADO.has(c.grupo));
  const total = (lista) => Math.round(lista.reduce((s, c) => s + c.total, 0) * 100) / 100;
  return {
    mes, de, ate,
    vendas: { quantidade: vendas.length, total: Math.round(vendas.reduce((s, v) => s + (Number(v.value) || 0), 0) * 100) / 100 },
    madeiras,
    m3Total: arred(madeiras.reduce((s, l) => s + l.m3, 0)),
    outrosProdutos: [...outros.values()].map((o) => ({ ...o, quantidade: arred(o.quantidade, 2) })).sort((a, b) => a.material.localeCompare(b.material, "pt-BR")),
    vendasSemItens: { quantidade: semItens, valor: Math.round(semItensValor * 100) / 100 },
    despesas, totalDespesas: total(despesas),
    aParte, totalAParte: total(aParte),
  };
}
