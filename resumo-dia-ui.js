// Relatórios › Resumo do dia: o fechamento do balcão. Panorama do caixa por conta (com a gaveta esperado ×
// contado), vendido × entrou no caixa, entradas por forma, saídas por conta, lista do dia com 🖨 Vias,
// cheques, orçamentos e resultado (controle interno). Imprimir fechamento: 1 página A4 (+ a lista, se for longa).
import { resumoDoDia } from "./lib/resumoDia.js";
import { somarDias } from "./lib/orcamentos.js";
import { lojaDaConfig } from "./lib/impressao.js";
import { pontoEquilibrioMedio } from "./lib/financeiro.js";
import { hojeSP } from "./lib/datas.js";
import { fechamentoDoPeriodo } from "./lib/estoque.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const moeda = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
const dataBR = (d) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
const horaBR = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—");
const pct = (v) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const C = () => window.Caixa;
const hoje = () => C()?.hoje() || hojeSP();

const estado = { modo: "dia", de: null, ate: null, periodo: false, mes: null, filtro: "todos", semCusto: false, el: null, r: null };
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const fimDoMes = (mes) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const mesVizinho = (mes, n) => { const [a, m] = mes.split("-").map(Number); const d = new Date(Date.UTC(a, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const ehMes = () => estado.modo === "mes";
const ehAno = () => estado.modo === "ano";
const ehPer = () => estado.modo === "periodo"; // Relatórios › Período: de tal dia a tal dia ou de tal mês a tal mês
const ehLongo = () => ehMes() || ehAno() || ehPer();
const ehPeriodo = () => ehLongo() || (estado.periodo && estado.ate !== estado.de);
const mesComPeriodo = () => ehMes() && estado.mesPer && estado.mesAte > estado.mes; // Mês com "Período: até tal mês"
const nomeMesCurto = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

function calcular(de = estado.de, ate = ehLongo() || estado.periodo ? estado.ate : estado.de) {
  return resumoDoDia({
    lancamentos: C().itens, estornados: C().estornados || [], config: C().configFinanceiro, saldos: C().saldos || {},
    de, ate, clientes: window.Clientes?.lista || [], orcamentos: window.Orcamentos?.lista || [],
  });
}

const rotuloDia = () => {
  if (ehAno()) return `ano de ${estado.ano}${estado.ate < `${estado.ano}-12-31` ? ` (até ${dataBR(estado.ate).slice(0, 5)})` : ""}`;
  if (ehPer()) return estado.pTipo === "meses"
    ? (estado.pMesDe === estado.pMesAte ? nomeMesCurto(estado.pMesDe) : `de ${nomeMesCurto(estado.pMesDe)} a ${nomeMesCurto(estado.pMesAte)}`) + (estado.ate < fimDoMes(estado.pMesAte) ? ` (até ${dataBR(estado.ate)})` : "")
    : `de ${dataBR(estado.de)} a ${dataBR(estado.ate)}`;
  if (mesComPeriodo()) return `de ${nomeMesCurto(estado.mes)} a ${nomeMesCurto(estado.mesAte)}${estado.ate < fimDoMes(estado.mesAte) ? ` (até ${dataBR(estado.ate)})` : ""}`;
  if (ehMes()) { const [a, m] = estado.mes.split("-"); return `${MESES[Number(m) - 1]} de ${a}${estado.mes === hoje().slice(0, 7) ? ` (até ${dataBR(hoje()).slice(0, 5)})` : ""}`; }
  if (estado.periodo && estado.ate !== estado.de) return `de ${dataBR(estado.de)} a ${dataBR(estado.ate)}`;
  return estado.de === hoje() ? `hoje, ${dataBR(estado.de)}` : dataBR(estado.de);
};
const quando = () => (mesComPeriodo() ? "no período" : ehMes() ? "no mês" : ehAno() ? "no ano" : ehPer() ? "no período" : estado.periodo && estado.ate !== estado.de ? "no período" : estado.de === hoje() ? "hoje" : "no dia");

/**
 * Relatórios › Dia (modo "dia") e › Mês (modo "mes"): o mesmo layout, na ordem em que se lê.
 * 1. data · 2. a resposta em três números · 3. caixa por conta · 4. entradas e saídas · 5. movimentos (recolhidos) · 6. mais detalhes
 */
function render(el, modo = estado.modo) {
  estado.el = el;
  // O Dia guarda o seu dia/período: ir ao Mês, Ano ou Período e voltar não troca o dia escolhido
  if (estado.modo === "dia" && modo !== "dia" && estado.de) estado.diaSalvo = { de: estado.de, ate: estado.ate, periodo: estado.periodo };
  if (modo === "dia" && estado.modo !== "dia" && estado.diaSalvo) Object.assign(estado, estado.diaSalvo);
  estado.modo = modo;
  if (!C()) return;
  if (!estado.de) { estado.de = hoje(); estado.ate = hoje(); }
  if (!estado.mes) estado.mes = hoje().slice(0, 7);
  if (!estado.ano) estado.ano = hoje().slice(0, 4);
  if (!estado.pTipo) Object.assign(estado, { pTipo: "meses", pMesDe: `${hoje().slice(0, 4)}-01`, pMesAte: hoje().slice(0, 7), pDiaDe: `${hoje().slice(0, 7)}-01`, pDiaAte: hoje() });
  const ateHoje = (d) => (d > hoje() ? hoje() : d);
  if (ehMes()) { estado.de = `${estado.mes}-01`; estado.ate = ateHoje(fimDoMes(mesComPeriodo() ? estado.mesAte : estado.mes)); }
  if (ehAno()) { estado.de = `${estado.ano}-01-01`; estado.ate = ateHoje(`${estado.ano}-12-31`); }
  if (ehPer()) {
    if (estado.pTipo === "meses") { estado.de = `${estado.pMesDe}-01`; estado.ate = ateHoje(fimDoMes(estado.pMesAte)); }
    else { estado.de = estado.pDiaDe; estado.ate = estado.pDiaAte; }
  }
  if (!window.Clientes?.lista?.length && !estado.pediuClientes) { estado.pediuClientes = true; window.Clientes?.carregar().then(() => render(el)); }
  const r = (estado.r = calcular());
  const q = r.quadros;
  const ab = C().saldos?.abertura;
  const nMov = r.detalhada.length;
  el.innerHTML = `
  <section class="glass-panel dia-barra">
    <div class="dia-nav">
      ${ehAno()
        ? `<span class="dia-setas"><button class="btn-icon" id="dia-ant" title="Ano anterior" aria-label="Ano anterior">◀</button>
           <input type="number" id="dia-ano" value="${estado.ano}" min="2020" max="2100" aria-label="Ano" class="dia-ano">
           <button class="btn-icon" id="dia-prox" title="Ano seguinte" aria-label="Ano seguinte">▶</button></span>
           <button class="btn-icon" id="dia-hoje">Este ano</button>`
        : ehPer()
        ? `<div class="segmentado" id="per-tipo" role="radiogroup" aria-label="Período por">
             <label><input type="radio" name="per-tipo" value="meses" ${estado.pTipo === "meses" ? "checked" : ""}><span>De mês a mês</span></label>
             <label><input type="radio" name="per-tipo" value="dias" ${estado.pTipo === "dias" ? "checked" : ""}><span>De dia a dia</span></label>
           </div>
           ${estado.pTipo === "meses"
             ? `<label>De <input type="month" id="per-mde" value="${estado.pMesDe}" max="${hoje().slice(0, 7)}"></label><label>até <input type="month" id="per-mate" value="${estado.pMesAte}" max="${hoje().slice(0, 7)}"></label>`
             : `<label>De <input type="date" id="per-dde" value="${estado.pDiaDe}" max="${hoje()}"></label><label>até <input type="date" id="per-date" value="${estado.pDiaAte}" max="${hoje()}"></label>`}`
        : ehMes()
        ? `<span class="dia-setas"><button class="btn-icon" id="dia-ant" title="Mês anterior" aria-label="Mês anterior">◀</button>
           <input type="month" id="dia-mes" value="${estado.mes}" aria-label="Mês">
           <button class="btn-icon" id="dia-prox" title="Mês seguinte" aria-label="Mês seguinte">▶</button></span>
           <button class="btn-icon" id="dia-hoje">Este mês</button>
           <span class="dia-per"><label class="check"><input type="checkbox" id="dia-mes-periodo" ${estado.mesPer ? "checked" : ""}> Período</label>
           <span id="dia-mes-periodo-campos" ${estado.mesPer ? "" : "hidden"}>até <input type="month" id="dia-mes-ate" value="${estado.mesAte || estado.mes}" min="${estado.mes}" max="${hoje().slice(0, 7)}" aria-label="Até o mês"></span></span>`
        : `<span class="dia-setas"><button class="btn-icon" id="dia-ant" title="Dia anterior" aria-label="Dia anterior">◀</button>
           <input type="date" id="dia-data" value="${estado.de}" aria-label="Dia">
           <button class="btn-icon" id="dia-prox" title="Dia seguinte" aria-label="Dia seguinte">▶</button></span>
           <button class="btn-icon" id="dia-hoje">Hoje</button>
           <span class="dia-per"><label class="check"><input type="checkbox" id="dia-periodo" ${estado.periodo ? "checked" : ""}> Período</label>
           <span id="dia-periodo-campos" ${estado.periodo ? "" : "hidden"}>até <input type="date" id="dia-ate" value="${estado.ate}" min="${estado.de}" aria-label="Até"></span></span>`}
    </div>
    <div class="dia-acoes">
      ${partesHtml()}
      <label class="check texto-suave"><input type="checkbox" id="dia-sem-custo" ${estado.semCusto ? "checked" : ""}> imprimir sem lucro</label>
      <button class="btn-primary" id="dia-imprimir">🖨 Imprimir ${mesComPeriodo() ? "relatório do período" : ehMes() ? "relatório do mês" : ehAno() ? "relatório do ano" : ehPer() ? "relatório do período" : "fechamento"}</button>
    </div>
  </section>
  ${ehMes() ? equilibrioHtml() : ""}

  <section class="dia-resposta" id="dia-numeros" aria-label="Resumo ${esc(quando())}">
    <h2 class="dia-titulo">${mesComPeriodo() ? "Período" : ehMes() ? "Mês" : ehAno() ? "Ano" : ehPer() ? "Período" : "Dia"} · ${esc(rotuloDia())}</h2>
    <div class="dia-tres">
      <div data-numero="vendeu"><span>Vendeu</span><strong>${moeda(q.vendido)}</strong><small>${q.pedidos} pedido${q.pedidos === 1 ? "" : "s"}${q.pedidos ? ` · média ${moeda(q.ticketMedio)}` : ""}</small></div>
      <div data-numero="entrou"><span>Entrou no caixa <button type="button" class="info" id="dia-info" aria-expanded="false" title="Por que é diferente de Vendeu?">ⓘ</button></span><strong class="ent">${moeda(q.entrou)}</strong><small>gaveta, Bradesco e PicPay</small></div>
      <div data-numero="saiu"><span>Saiu</span><strong class="${q.saiu ? "sai" : ""}">${moeda(q.saiu)}</strong><small>pago ${esc(quando())}</small></div>
      <div data-numero="sobrou"><span>Vendeu − Saiu</span><strong class="${q.sobrou < 0 ? "sai" : "ent"}">${moeda(q.sobrou)}</strong><small>${q.cartaoACair ? `${moeda(q.cartaoACair)} do cartão ainda vai cair` : "o que sobrou " + esc(quando())}</small></div>
    </div>
    <p class="dia-explica" id="dia-explica" hidden>“Vendeu” é tudo o que foi vendido, em qualquer forma. “Entrou no caixa” é o dinheiro que entrou de verdade: fiado e crédito não entram na hora, o débito entra no dia seguinte e o recebimento de fiado entra, mas não é venda ${esc(quando())}. Por isso “Entrou” pode ser menor que “Saiu” num dia bom: o cartão cai depois.</p>
    <p class="dia-linha" id="dia-linha-fiado">Fiado vendido ${moeda(q.fiadoVendido)} · Recebido de fiado ${moeda(q.recebidoFiado)}${q.recebidoAnterior ? ` (${moeda(q.recebidoAnterior)} da pasta, anterior à virada)` : ""}${q.cartaoACair ? ` · Cartão a cair nos próximos dias ${moeda(q.cartaoACair)}` : ""}</p>
  </section>

  <section class="glass-panel" id="dia-panorama">
    <div class="painel-titulo"><h2>Movimento por conta</h2><span class="texto-suave">o que entrou e saiu ${esc(quando())} (o saldo de cada conta fica em Caixa › Saldos)</span></div>
    <div class="table-container"><table class="tabela-fin tabela-panorama">
      <thead><tr><th>Conta</th><th class="num">+ Entradas</th><th class="num">− Saídas</th><th class="num">± Transf.</th><th class="num">= Movimento</th><th class="num">Cartão a cair</th></tr></thead>
      <tbody>${r.contas.porConta.map((c) => `<tr data-conta="${c.conta}"><td><strong>${esc(c.nome)}</strong>${c.recebiveisCartao ? `<small>${moeda(c.recebiveisCartao)} de cartão de vendas anteriores</small>` : ""}
        ${c.conta === "gaveta" && !ehPeriodo() ? gavetaHtml(r.contas.gaveta) : ""}</td>
        <td class="num ent">${c.entradas ? moeda(c.entradas) : "—"}</td><td class="num sai">${c.saidas ? moeda(c.saidas) : "—"}</td>
        <td class="num">${c.transferencias ? moeda(c.transferencias) : "—"}</td><td class="num"><strong>${moeda(c.movimento)}</strong></td>
        <td class="num">${c.cartaoACair ? moeda(c.cartaoACair) : "—"}</td></tr>`).join("")}</tbody>
      <tfoot><tr class="dre-total" id="dia-total-contas"><td>Total</td><td class="num">${moeda(r.contas.total.entradas)}</td><td class="num">${moeda(r.contas.total.saidas)}</td><td class="num">${moeda(r.contas.total.transferencias)}</td><td class="num">${moeda(r.contas.total.movimento)}</td><td class="num">${moeda(r.contas.total.cartaoACair)}</td></tr></tfoot>
    </table></div>
  </section>

  <div class="dia-colunas">
    <section class="glass-panel"><div class="painel-titulo"><h2>Entradas por forma</h2></div>${entradasHtml(r)}</section>
    <section class="glass-panel"><div class="painel-titulo"><h2>Saídas por categoria</h2><span class="texto-suave">a categoria escolhida ao lançar, das maiores para as menores</span></div>
      <div id="dia-despesas-mes"><p class="texto-suave">Carregando…</p></div>
      ${ehLongo() ? "" : `<details class="dia-recolhido"><summary>Ver cada saída (com "pago com")</summary>${saidasHtml(r)}</details>`}</section>
  </div>
  <section class="glass-panel" id="dia-madeira"><div class="painel-titulo"><h2>Madeira que saiu ${ehPeriodo() && !ehLongo() ? "no período" : quando()}</h2><span class="texto-suave">m³ de cada madeira vendida e quanto tem no estoque</span></div><div id="dia-madeira-conteudo"><p class="texto-suave">Carregando…</p></div></section>

  <details class="glass-panel dia-recolhido" id="dia-movimentos">
    <summary>Ver ${nMov === 1 ? "o movimento" : `os ${nMov} movimentos`} ${esc(nomePeriodo())}</summary>
    <div class="segmentado" id="dia-filtro" role="radiogroup" aria-label="Filtro">
      ${[["todos", "Todos"], ["entradas", "Entradas"], ["saidas", "Saídas"], ["vendas", "Vendas"], ["fiado", "Fiado"]].map(([v, t]) => `<label><input type="radio" name="dia-filtro" value="${v}" ${estado.filtro === v ? "checked" : ""}><span>${t}</span></label>`).join("")}
    </div>
    <div class="table-container"><table class="tabela-fin" id="dia-lista">
      <thead><tr><th>${ehPeriodo() ? "Data" : "Hora"}</th><th>Nº</th><th>Descrição / cliente</th><th>Tipo</th><th>Forma / pago com</th><th class="num">Entrada</th><th class="num">Saída</th><th></th></tr></thead>
      <tbody>${listaHtml(r)}</tbody>
    </table></div>
  </details>

  ${(ehAno() || ehPer() || mesComPeriodo()) && mesesDoPeriodo().length > 1 ? `<section class="glass-panel" id="dia-mes-a-mes"><div class="painel-titulo"><h2>Mês a mês</h2><span class="texto-suave">para comparar os meses ${esc(quando())}</span></div><div class="table-container">${mesAMesHtml(false)}</div></section>` : ""}
  ${ehMes() ? `<details class="glass-panel dia-recolhido" id="dia-dia-a-dia"><summary>Dia a dia do mês</summary><div id="dia-dia-a-dia-conteudo"><p class="texto-suave">Calculando…</p></div></details>` : ""}

  <details class="glass-panel dia-recolhido" id="dia-detalhes">
    <summary>Mais detalhes <span class="texto-suave">vendas por vendedor · cheques · orçamentos · despesas "Outros" · resultado</span></summary>
    ${vendedoresHtml()}
    <div class="dia-colunas">
      <div><h3>Cheques</h3>${chequesHtml(r)}</div>
      <div><h3>Orçamentos</h3>${orcamentosHtml(r)}</div>
    </div>
    ${outrasDespesasHtml(r)}
    <div class="sigilo" id="dia-resultado">
      <h3>Resultado <span class="texto-suave">(some no modo balcão)</span></h3>
      <table class="tabela-fin dia-resultado"><tbody>
        <tr><td>Vendas</td><td class="num">${moeda(r.resultado.vendas)}</td></tr>
        <tr><td>Custo das mercadorias</td><td class="num sai">−${moeda(r.resultado.cmv).replace("-", "")}</td></tr>
        <tr class="dre-total"><td>Lucro bruto <span class="texto-suave">· margem ${pct(r.resultado.margemPct)}</span></td><td class="num">${moeda(r.resultado.lucroBruto)}</td></tr>
      </tbody></table>
    </div>
  </details>`;
  ligar(el);
  carregarResumo().then(mostrarResumoMes).catch((e) => {
    for (const id of ["dia-madeira-conteudo", "dia-despesas-mes"]) { const x = $(id); if (x) x.innerHTML = `<p class="aviso aviso-erro">Não foi possível carregar: ${esc(e.message)}</p>`; }
  });
}

// Vendas por vendedor (dono e cada funcionário): nº de vendas, total e lucro bruto (o lucro some no modo balcão)
function vendedoresHtml() {
  const de = estado.de, ate = ehLongo() || estado.periodo ? estado.ate : estado.de;
  const grupos = new Map();
  for (const l of C().itens || []) {
    if (l.conta !== "venda_produtos" || !l.competencia || l.competencia < de || l.competencia > ate) continue;
    const nome = l.vendedor?.tipo === "funcionario" ? l.vendedor.nome : l.vendedor ? "Dono" : "Sem registro (antes do acesso dos funcionários)";
    const g = grupos.get(nome) || { nome, n: 0, total: 0, lucro: 0 };
    g.n += 1;
    g.total += Math.round(Number(l.value || 0) * 100);
    g.lucro += Math.round((Number(l.value || 0) - Number(l.frete || 0) - Number(l.cmv || 0)) * 100);
    grupos.set(nome, g);
  }
  if (!grupos.size) return "";
  const linhas = [...grupos.values()].sort((a, b) => b.total - a.total);
  return `<div id="dia-vendedores"><h3>Vendas por vendedor</h3>
    <div class="table-container"><table class="tabela-fin"><thead><tr><th>Vendedor</th><th class="num">Vendas</th><th class="num">Total</th><th class="num sigilo">Lucro bruto</th></tr></thead>
    <tbody>${linhas.map((g) => `<tr><td>${esc(g.nome)}</td><td class="num">${g.n}</td><td class="num">${moeda(g.total / 100)}</td><td class="num sigilo">${moeda(g.lucro / 100)}</td></tr>`).join("")}</tbody></table></div></div>`;
}

// Mês: quanto vender para empatar (média dos 3 meses completos anteriores), no topo
function equilibrioHtml() {
  const pe = pontoEquilibrioMedio(C().itens, C().configFinanceiro, hoje().slice(0, 7), 3);
  if (!pe) return "";
  const nomes = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const meses = pe.meses.map((m) => `${nomes[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`).join(", ");
  const pctMc = (pe.margemContribuicaoPct * 100).toFixed(1).replace(".", ",");
  if (pe.pontoEquilibrio == null) return `<div class="equilibrio aviso aviso-alerta" id="rel-equilibrio"><span>Quanto preciso vender por mês para empatar</span><strong>Sem ponto de equilíbrio</strong><small>A margem de ${meses} ficou negativa (${pctMc}%): vender mais não cobre os custos. Verifique custos e preços.</small></div>`;
  const vendeuMes = estado.mes === hoje().slice(0, 7) ? estado.r?.quadros.vendido ?? calcular().quadros.vendido : null;
  return `<div class="equilibrio" id="rel-equilibrio">
    <span>Quanto preciso vender por mês para empatar</span>
    <strong id="rel-equilibrio-valor">${moeda(pe.pontoEquilibrio)}</strong>
    <small>Custos fixos médios ${moeda(pe.custosFixosMedia)} ÷ margem de ${pctMc}% · média de ${meses}</small>
    ${vendeuMes != null ? `<small>Este mês até ${dataBR(hoje()).slice(0, 5)}: ${moeda(vendeuMes)}${vendeuMes < pe.pontoEquilibrio ? ` (faltam ${moeda(pe.pontoEquilibrio - vendeuMes)})` : " (já empatou)"}</small>` : ""}
  </div>`;
}

// Mês › Dia a dia: só calcula quando abre (um resumo por dia)
function diaADiaHtml() {
  const linhas = [];
  for (let d = estado.de; d <= estado.ate; d = somarDias(d, 1)) {
    const r = calcular(d, d);
    if (!r.quadros.vendido && !r.quadros.entrou && !r.quadros.saiu) continue;
    linhas.push(`<tr data-dia="${d}"><td><button type="button" class="link-suave" data-ir-dia="${d}">${dataBR(d)}</button></td><td class="num">${moeda(r.quadros.vendido)}</td><td class="num ent">${moeda(r.quadros.entrou)}</td><td class="num sai">${moeda(r.quadros.saiu)}</td><td class="num"><strong>${moeda(r.contas.total.fim)}</strong></td></tr>`);
  }
  return `<div class="table-container"><table class="tabela-fin"><thead><tr><th>Dia</th><th class="num">Vendeu</th><th class="num">Entrou</th><th class="num">Saiu</th><th class="num">Caixa no fim</th></tr></thead>
    <tbody>${linhas.join("") || '<tr><td colspan="5" class="texto-suave">Nenhum movimento no mês.</td></tr>'}</tbody></table></div>`;
}

// Despesas "Outros" do período (para não virar depósito de tudo: o dono vê e reclassifica em Caixa › Lançamentos)
function outrasDespesasHtml(r) {
  const g = r.saidas.grupos.find((x) => x.grupo === "Outras despesas");
  if (!g) return "";
  return `<div id="dia-outras-despesas"><h3>Despesas "Outros" ${esc(quando())} <span class="texto-suave">· ${moeda(g.total)}</span></h3>
    <table class="tabela-fin"><tbody>${g.itens.map((i) => `<tr><td>${dataBR(i.data)}</td><td>${esc(i.descricao)}</td><td>${esc(i.pagoCom)}</td><td class="num">${moeda(i.valor)}</td></tr>`).join("")}</tbody></table>
    <p class="texto-suave">Dá para mudar para a conta certa em Caixa › Lançamentos (selecionar › Aplicar conta).</p></div>`;
}

function gavetaHtml(g) {
  if (!g) return `<button type="button" class="btn-icon mini" id="dia-ir-gaveta">Fechar gaveta</button>`;
  return `<small class="${g.bateu ? "texto-ok" : "texto-ruim"}" id="dia-gaveta">contado ${moeda(g.contado)} · ${g.bateu ? "bateu" : `${g.diferenca < 0 ? "faltou" : "sobrou"} ${moeda(Math.abs(g.diferenca))}`} <span class="texto-suave">(esperado ${moeda(g.esperado)})</span></small>`;
}

function entradasHtml(r) {
  const e = r.entradas;
  return `<div class="table-container"><table class="tabela-fin" id="dia-entradas">
    <thead><tr><th>Forma</th><th class="num">Qtd.</th><th class="num">Valor</th></tr></thead>
    <tbody>
      ${e.formas.map((f) => `<tr><td>${esc(f.nome)}${f.naoEntraNoCaixa ? ' <small class="texto-suave">não entra no caixa</small>' : ""}</td><td class="num">${f.quantidade}</td><td class="num">${moeda(f.valor)}</td></tr>`).join("") || '<tr><td colspan="3" class="texto-suave">Nenhuma venda.</td></tr>'}
      ${e.recebimentos.length ? `<tr class="dre-sub"><td colspan="3"><strong>Recebimentos de fiado</strong></td></tr>${e.recebimentos.map((f) => `<tr><td>${esc(f.nome)}${f.anterior ? ` <small class="texto-suave">${moeda(f.anterior)} de fiado anterior à virada</small>` : ""}</td><td class="num">${f.quantidade}</td><td class="num">${moeda(f.valor)}</td></tr>`).join("")}` : ""}
    </tbody>
    <tfoot>
      <tr class="dre-total"><td>Total (vendas ${moeda(e.totalVendas)} + recebimentos ${moeda(e.totalRecebimentos)})</td><td></td><td class="num" id="dia-entradas-total">${moeda(e.total)}</td></tr>
      ${e.freteCobrado ? `<tr><td colspan="2" class="texto-suave">Frete cobrado (já incluído nas vendas)</td><td class="num texto-suave">${moeda(e.freteCobrado)}</td></tr>` : ""}
      ${e.outras.map((o) => `<tr><td colspan="2">Outra entrada: ${esc(o.descricao)} <small class="texto-suave">${esc(o.conta)} · fora do total</small></td><td class="num">${moeda(o.valor)}</td></tr>`).join("")}
    </tfoot></table></div>`;
}

function saidasHtml(r) {
  const s = r.saidas;
  if (!s.grupos.length) return '<p class="texto-suave">Nenhuma saída paga.</p>';
  return `<div class="table-container"><table class="tabela-fin" id="dia-saidas">
    <thead><tr><th>Conta</th><th>Pago com</th><th class="num">Valor</th></tr></thead>
    <tbody>${s.grupos.map((g) => `<tr class="dre-sub"><td colspan="2"><strong>${esc(g.grupo)}</strong></td><td class="num"><strong>${moeda(g.total)}</strong></td></tr>
      ${g.itens.map((i) => `<tr><td>${esc(i.descricao)}${i.fornecedor ? `<small>${esc(i.fornecedor)}</small>` : ""}</td><td>${esc(i.pagoCom)}</td><td class="num">${moeda(i.valor)}</td></tr>`).join("")}`).join("")}</tbody>
    <tfoot><tr class="dre-total"><td colspan="2">Total das saídas</td><td class="num">${moeda(s.total)}</td></tr></tfoot></table></div>`;
}

function filtrar(l) {
  if (estado.filtro === "entradas") return l.entrada != null;
  if (estado.filtro === "saidas") return l.saida != null;
  if (estado.filtro === "vendas") return l.venda;
  if (estado.filtro === "fiado") return l.fiado;
  return true;
}

function listaHtml(r) {
  const linhas = r.detalhada.filter(filtrar);
  return linhas.map((l) => `<tr class="${l.estornado ? "estornado" : ""}" ${l.venda && !l.estornado ? `data-dia-venda="${esc(l.id)}"` : ""}>
      <td>${ehPeriodo() ? dataBR(l.data) : horaBR(l.hora)}</td><td>${l.numero ? `<strong>${esc(l.numero)}</strong>` : ""}</td>
      <td>${esc(l.descricao)}${l.cliente ? `<small>${esc(l.cliente)}</small>` : ""}${l.estornado ? '<small class="texto-ruim">estornada</small>' : ""}</td>
      <td>${esc(l.tipo)}</td><td>${esc(l.forma)}</td>
      <td class="num type-income">${l.entrada != null ? moeda(l.entrada) : l.transferencia != null ? `<small class="texto-suave">${moeda(l.transferencia)}</small>` : ""}</td>
      <td class="num type-expense">${l.saida != null ? moeda(l.saida) : ""}</td>
      <td>${l.venda && !l.estornado ? `<button class="btn-icon mini" data-dia-vias="${esc(l.id)}">🖨 Vias</button>` : ""}</td></tr>`).join("")
    || '<tr><td colspan="8" class="texto-suave">Nada lançado.</td></tr>';
}

function chequesHtml(r) {
  const c = r.cheques;
  const bloco = (t, l) => (l.length ? `<div><strong>${t}</strong> (${l.length}): ${l.map((x) => `${x.numero ? `nº ${esc(x.numero)} ` : ""}${esc(x.quem)} ${moeda(x.valor)}`).join(" · ")}</div>` : "");
  return [bloco("Recebidos", c.recebidos), bloco("Emitidos", c.emitidos), bloco("Compensados", c.compensados), bloco("Devolvidos", c.devolvidos)].join("") || '<p class="texto-suave">Nenhum cheque.</p>';
}

function orcamentosHtml(r) {
  const o = r.orcamentos;
  const bloco = (t, l) => `<div><strong>${t}:</strong> ${l.length}${l.length ? ` · ${l.map((x) => `${esc(x.id)} ${moeda(x.total)}`).join(", ")}` : ""}</div>`;
  return bloco("Criados", o.criados) + bloco("Convertidos em venda", o.convertidos) + bloco("Perdidos", o.perdidos);
}

function ligar(el) {
  if (ehAno()) {
    const irAno = (a) => { estado.ano = String(a); render(el); };
    $("dia-ant").addEventListener("click", () => irAno(Number(estado.ano) - 1));
    $("dia-prox").addEventListener("click", () => irAno(Number(estado.ano) + 1));
    $("dia-hoje").addEventListener("click", () => irAno(hoje().slice(0, 4)));
    $("dia-ano").addEventListener("change", (e) => { const a = Number(e.target.value); if (a >= 2020 && a <= 2100) irAno(a); });
  } else if (ehPer()) {
    el.querySelectorAll('input[name="per-tipo"]').forEach((r) => r.addEventListener("change", () => { estado.pTipo = r.value; render(el); }));
    const corrigir = (a, b) => (a > b ? [b, a] : [a, b]);
    if (estado.pTipo === "meses") {
      for (const id of ["per-mde", "per-mate"]) $(id).addEventListener("change", () => {
        if (!$("per-mde").value || !$("per-mate").value) return;
        [estado.pMesDe, estado.pMesAte] = corrigir($("per-mde").value, $("per-mate").value); render(el);
      });
    } else {
      for (const id of ["per-dde", "per-date"]) $(id).addEventListener("change", () => {
        if (!$("per-dde").value || !$("per-date").value) return;
        [estado.pDiaDe, estado.pDiaAte] = corrigir($("per-dde").value, $("per-date").value); render(el);
      });
    }
  } else if (ehMes()) {
    const irMes = (m) => { estado.mes = m; if (!estado.mesAte || estado.mesAte < m) estado.mesAte = m; render(el); };
    $("dia-mes-periodo").addEventListener("change", (e) => { estado.mesPer = e.target.checked; if (!estado.mesAte || estado.mesAte < estado.mes) estado.mesAte = estado.mes; render(el); });
    $("dia-mes-ate").addEventListener("change", (e) => { if (e.target.value) { estado.mesAte = e.target.value < estado.mes ? estado.mes : e.target.value; render(el); } });
    $("dia-ant").addEventListener("click", () => irMes(mesVizinho(estado.mes, -1)));
    $("dia-prox").addEventListener("click", () => irMes(mesVizinho(estado.mes, 1)));
    $("dia-hoje").addEventListener("click", () => irMes(hoje().slice(0, 7)));
    $("dia-mes").addEventListener("change", (e) => e.target.value && irMes(e.target.value));
    $("dia-dia-a-dia").addEventListener("toggle", (e) => { if (e.target.open) $("dia-dia-a-dia-conteudo").innerHTML = diaADiaHtml(); });
    $("dia-dia-a-dia").addEventListener("click", (e) => {
      const d = e.target.closest("[data-ir-dia]")?.dataset.irDia;
      if (d) { estado.de = estado.ate = d; estado.periodo = false; window.Financeiro.irPara("relatorios", "dia"); }
    });
  } else {
    const ir = (d) => { estado.de = d; if (!estado.periodo || estado.ate < d) estado.ate = d; render(el); };
    $("dia-ant").addEventListener("click", () => ir(somarDias(estado.de, -1)));
    $("dia-prox").addEventListener("click", () => ir(somarDias(estado.de, 1)));
    $("dia-hoje").addEventListener("click", () => { estado.periodo = false; ir(hoje()); });
    $("dia-data").addEventListener("change", (e) => e.target.value && ir(e.target.value));
    $("dia-periodo").addEventListener("change", (e) => { estado.periodo = e.target.checked; if (!estado.periodo) estado.ate = estado.de; render(el); });
    $("dia-ate")?.addEventListener("change", (e) => { if (e.target.value) { estado.ate = e.target.value < estado.de ? estado.de : e.target.value; render(el); } });
  }
  $("dia-info").addEventListener("click", (e) => { const ab = $("dia-explica").hidden; $("dia-explica").hidden = !ab; e.currentTarget.setAttribute("aria-expanded", String(ab)); });
  $("dia-sem-custo").addEventListener("change", (e) => { estado.semCusto = e.target.checked; });
  el.querySelectorAll("[data-parte]").forEach((c) => c.addEventListener("change", () => guardarParte(c.dataset.parte, c.checked)));
  $("dia-imprimir").addEventListener("click", imprimirFechamento);
  $("dia-filtro").addEventListener("change", (e) => { estado.filtro = e.target.value; $("dia-lista").querySelector("tbody").innerHTML = listaHtml(estado.r); });
  $("dia-ir-gaveta")?.addEventListener("click", () => window.Financeiro.irPara("caixa", "saldos"));
  // Clicar na venda abre o pedido (com a opção de reimprimir as vias)
  $("dia-lista").addEventListener("click", (e) => {
    const tr = e.target.closest("[data-dia-venda]");
    const b = e.target.closest("[data-dia-vias]");
    const id = b?.dataset.diaVias || tr?.dataset.diaVenda;
    if (id) window.Vendas?.vias(id);
  });
}

// ---------- Resumo do período: saídas por categoria e madeira que saiu (de /api/fechamento e /api/estoque) ----------
// Vale para o dia, o período e o mês. Saídas pela data de competência, na categoria escolhida ao lançar.

const m3n = (v) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v || 0);
const metrosN = (v) => `${new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v || 0)} m`;
const pctN = (v) => `${new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v || 0)}%`;

function periodoAtual() {
  if (ehLongo()) return { de: estado.de, ate: estado.ate };
  return { de: estado.de, ate: ehPeriodo() ? estado.ate : estado.de };
}
const nomePeriodo = () => (ehMes() ? "do mês" : ehAno() ? "do ano" : ehPeriodo() ? "do período" : "do dia");

async function carregarResumo() {
  const { de, ate } = periodoAtual();
  const chave = `${de}|${ate}`;
  if (estado.resumo?.chave === chave && Date.now() - estado.resumo.em < 30000) return estado.resumo;
  const [f, e] = await Promise.all([window.api(`/api/fechamento?de=${de}&ate=${ate}`), window.api(`/api/estoque?de=${de}&ate=${ate}`)]);
  estado.resumo = { chave, de, ate, em: Date.now(), f, pan: e.panorama, temContagem: e.registros.some((x) => x.tipo === "contagem" && !x.excluido) };
  return estado.resumo;
}
// nome antigo (o render chama este)
const carregarResumoMes = carregarResumo;

/** Uma linha por madeira: o que saiu no período (m³, metros e peças) e quanto tem no estoque no fim dele. */
function linhasMadeira(rm) {
  const nomes = new Map();
  for (const m of rm.f.madeiras) nomes.set(m.madeira, { madeira: m.madeira, vendido: m.m3, metros: m.metros, pecas: m.pecas, tem: null, contada: false });
  for (const m of rm.pan.madeiras) {
    const l = nomes.get(m.madeira) || { madeira: m.madeira, vendido: 0, metros: 0, pecas: 0, tem: null };
    l.tem = m.conhecida ? m.fim : null; l.contada = m.conhecida;
    nomes.set(m.madeira, l);
  }
  return [...nomes.values()].sort((a, b) => (b.vendido - a.vendido) || a.madeira.localeCompare(b.madeira, "pt-BR"));
}

function madeiraHtml(rm, impresso = false) {
  const linhas = linhasMadeira(rm).filter((l) => l.vendido || !impresso || l.tem != null);
  if (!linhas.length) return `<p class="texto-suave">Nenhuma madeira saiu ${nomePeriodo()} (vendas com itens).</p>`;
  const f = rm.f;
  return `<table class="${impresso ? "" : "tabela-fin tabela-dre "}tabela-madeira-mes"><thead><tr><th>Madeira</th><th class="num">Saiu (m³)</th><th class="num">%</th><th class="num">Metros lineares</th><th class="num">Peças</th><th class="num">Tem no estoque (m³)</th></tr></thead>
    <tbody>${linhas.map((l) => `<tr><td><strong>${esc(l.madeira)}</strong>${!l.contada ? ' <small class="texto-suave">sem contagem</small>' : ""}</td>
      <td class="num">${l.vendido ? `<strong>${m3n(l.vendido)}</strong>` : "—"}</td><td class="num">${l.vendido && f.m3Total ? pctN((l.vendido / f.m3Total) * 100) : ""}</td>
      <td class="num">${l.metros ? metrosN(l.metros) : "—"}</td><td class="num">${l.pecas || "—"}</td>
      <td class="num">${l.tem == null ? "—" : m3n(l.tem)}</td></tr>`).join("")}</tbody>
    <tfoot><tr class="${impresso ? "fech-total" : "dre-total"}"><td>Total</td><td class="num">${m3n(f.m3Total)}</td><td></td><td></td><td></td><td class="num">${rm.temContagem ? m3n(rm.pan.totais.fim) : "—"}</td></tr></tfoot></table>
    ${f.outrosProdutos.length ? `<p class="texto-suave">Outros produtos (não contam em m³): ${f.outrosProdutos.map((o) => `${esc(o.material)} ${String(Math.round(o.quantidade * 100) / 100).replace(".", ",")} ${esc(o.unidade || "")}`).join(" · ")}.</p>` : ""}
    ${f.vendasSemItens.quantidade ? `<p class="texto-suave">⚠ ${f.vendasSemItens.quantidade} venda(s) sem itens (${moeda(f.vendasSemItens.valor)}) ficam fora do m³.</p>` : ""}`;
}

/** Saídas por categoria (a conta escolhida ao lançar: Combustível, Salários...), das maiores para as menores. */
function saidasCategoriaHtml(rm, impresso = false) {
  const f = rm.f;
  const cats = [...f.despesas].sort((a, b) => b.total - a.total);
  const linha = (c) => `<tr><td>${esc(c.nome)}${impresso ? "" : ` <small class="texto-suave">${esc(c.grupoNome)}</small>`}</td><td class="num">${c.lancamentos}</td>
      <td class="num">${f.totalDespesas ? pctN((c.total / f.totalDespesas) * 100) : ""}</td><td class="num"><b>${moeda(c.total)}</b></td></tr>
    ${c.descricoes.map((d) => `<tr class="dre-sub"><td>${esc(d.descricao)}</td><td></td><td></td><td class="num">${moeda(d.total)}</td></tr>`).join("")}`;
  return `<table class="${impresso ? "" : "tabela-fin tabela-dre"}"><thead><tr><th>Categoria</th><th class="num">Qtd</th><th class="num">%</th><th class="num">Valor</th></tr></thead>
    <tbody>${cats.map(linha).join("") || `<tr><td colspan="4">Nenhuma saída ${nomePeriodo()}</td></tr>`}</tbody>
    <tfoot><tr class="${impresso ? "fech-total" : "dre-total"}"><td>Total das saídas</td><td></td><td></td><td class="num">${moeda(f.totalDespesas)}</td></tr></tfoot></table>
    ${f.aParte.length ? `<p class="texto-suave">Fora das despesas (não entram no total): ${f.aParte.map((c) => `${esc(c.nome)} ${moeda(c.total)}`).join(" · ")}.</p>` : ""}`;
}
const despesasMesHtml = saidasCategoriaHtml;

function mostrarResumoMes(rm) {
  const { de, ate } = periodoAtual();
  if (rm.chave !== `${de}|${ate}`) return;
  const a = $("dia-madeira-conteudo"), b = $("dia-despesas-mes");
  if (a) a.innerHTML = `<div class="table-container">${madeiraHtml(rm)}</div>`;
  if (b) b.innerHTML = `<div class="table-container">${saidasCategoriaHtml(rm)}</div>`;
}

// ---------- Mês a mês (Ano e Período): vendas, entradas, saídas por categoria e madeira de cada mês ----------

function mesesDoPeriodo() {
  const meses = [];
  for (let m = estado.de.slice(0, 7); m <= estado.ate.slice(0, 7) && meses.length < 36; m = mesVizinho(m, 1)) meses.push(m);
  return meses;
}

function mesAMesHtml(impresso) {
  const linhas = mesesDoPeriodo().map((m) => {
    const de = estado.de > `${m}-01` ? estado.de : `${m}-01`;
    const ate = estado.ate < fimDoMes(m) ? estado.ate : fimDoMes(m);
    const r = calcular(de, ate);
    const f = fechamentoDoPeriodo(C().itens, de, ate);
    return { m, vendeu: r.quadros.vendido, pedidos: r.quadros.pedidos, entrou: r.entradas.total, saidas: f.totalDespesas, m3: f.m3Total };
  });
  const soma = (k) => linhas.reduce((s, l) => s + l[k], 0);
  const maior = Math.max(...linhas.map((l) => l.vendeu), 0);
  return `<table class="${impresso ? "" : "tabela-fin tabela-dre "}tabela-mes-a-mes"><thead><tr><th>Mês</th><th class="num">Vendeu</th><th class="num">Pedidos</th><th class="num">Entradas</th><th class="num">Saídas (categorias)</th><th class="num">Vendeu − Saídas</th><th class="num">Madeira (m³)</th></tr></thead>
    <tbody>${linhas.map((l) => `<tr><td>${esc(nomeMesCurto(l.m))}${!impresso && maior && l.vendeu === maior ? ' <small class="texto-suave">maior venda</small>' : ""}</td>
      <td class="num"><b>${moeda(l.vendeu)}</b></td><td class="num">${l.pedidos}</td><td class="num">${moeda(l.entrou)}</td><td class="num">${moeda(l.saidas)}</td>
      <td class="num">${moeda(l.vendeu - l.saidas)}</td><td class="num">${m3n(l.m3)}</td></tr>`).join("")}</tbody>
    <tfoot><tr class="${impresso ? "fech-total" : "dre-total"}"><td>Total</td><td class="num">${moeda(soma("vendeu"))}</td><td class="num">${soma("pedidos")}</td><td class="num">${moeda(soma("entrou"))}</td><td class="num">${moeda(soma("saidas"))}</td><td class="num">${moeda(soma("vendeu") - soma("saidas"))}</td><td class="num">${m3n(soma("m3"))}</td></tr></tfoot></table>`;
}

// ---------- O que sai na impressão (escolha guardada no aparelho) ----------

const PARTES = [
  ["contas", "Movimento por conta"], ["entradas", "Entradas por forma"], ["saidas", "Saídas por categoria"],
  ["madeira", "Madeira que saiu (m³)"], ["meses", "Mês a mês (ano e período)"], ["resultado", "Resultado"], ["lista", "Lista de lançamentos"],
];
function partesEscolhidas() {
  let salvo = {};
  try { salvo = JSON.parse(localStorage.getItem("madeireira_partes_relatorio") || "{}") || {}; } catch { /* sem armazenamento */ }
  const padrao = { contas: true, entradas: true, saidas: true, madeira: true, meses: true, resultado: true, lista: !ehLongo() };
  return Object.fromEntries(PARTES.map(([k]) => [k, salvo[k] ?? padrao[k]]));
}
function guardarParte(k, v) {
  try { const s = JSON.parse(localStorage.getItem("madeireira_partes_relatorio") || "{}") || {}; s[k] = v; localStorage.setItem("madeireira_partes_relatorio", JSON.stringify(s)); } catch { /* sem armazenamento */ }
}
function partesHtml() {
  const p = partesEscolhidas();
  return `<details class="dia-partes"><summary>O que sai na impressão</summary>
    <div class="dia-partes-lista">${PARTES.map(([k, nome]) => `<label class="check"><input type="checkbox" data-parte="${k}" ${p[k] ? "checked" : ""}> ${nome}</label>`).join("")}</div></details>`;
}

// ---------- Imprimir: relatório A4 profissional (cabeçalho da loja, resumo, entradas, saídas por categoria, madeira) ----------

async function imprimirFechamento() {
  const partes = partesEscolhidas();
  let rm = null;
  if (partes.saidas || partes.madeira) {
    try { rm = await carregarResumo(); } catch (e) { if (!confirm(`Não foi possível carregar as saídas por categoria e a madeira (${e.message}). Imprimir sem elas?`)) return; }
  }
  const r = estado.r;
  const q = r.quadros;
  const cfg = C().configFinanceiro;
  const loja = lojaDaConfig(cfg);
  const cnpj = loja.cnpj;
  const comCusto = partes.resultado && !estado.semCusto && !document.body.classList.contains("modo-balcao");
  const { de, ate } = periodoAtual();
  const titulo = mesComPeriodo() ? "Relatório do período" : ehMes() ? "Relatório do mês" : ehAno() ? "Relatório do ano" : ehPeriodo() ? "Relatório do período" : "Fechamento do dia";
  const quando = ehLongo() ? rotuloDia() : ehPeriodo() ? `${dataBR(de)} a ${dataBR(ate)}` : dataBR(de);
  const LISTA_CABE = 8;
  const lista = r.detalhada;
  const listaHtmlImp = `<h3>Lançamentos (${lista.length})</h3><table><thead><tr><th>${ehPeriodo() ? "Data" : "Hora"}</th><th>Nº</th><th>Descrição</th><th>Tipo</th><th>Forma</th><th class="num">Entrada</th><th class="num">Saída</th></tr></thead>
    <tbody>${lista.map((l) => `<tr class="${l.estornado ? "estornado" : ""}"><td>${ehPeriodo() ? dataBR(l.data) : horaBR(l.hora)}</td><td>${esc(l.numero)}</td><td>${esc(l.descricao)}${l.cliente ? ` · ${esc(l.cliente)}` : ""}${l.estornado ? " (estornada)" : ""}</td><td>${esc(l.tipo)}</td><td>${esc(l.forma)}</td>
      <td class="num">${l.entrada != null ? moeda(l.entrada) : ""}</td><td class="num">${l.saida != null ? moeda(l.saida) : ""}</td></tr>`).join("")}</tbody></table>`;
  const listaJunto = partes.lista && lista.length && lista.length <= LISTA_CABE;
  const g = r.contas.gaveta;
  const contato = [loja.endereco, loja.cidade, loja.telefone, cnpj ? `CNPJ ${cnpj}` : ""].filter(Boolean).join(" · ");
  const entradasHtmlImp = `<table><thead><tr><th>Forma</th><th class="num">Qtd</th><th class="num">%</th><th class="num">Valor</th></tr></thead><tbody>
      ${r.entradas.formas.map((f) => `<tr><td>${esc(f.nome)}${f.naoEntraNoCaixa ? " <small>(não entra no caixa)</small>" : ""}</td><td class="num">${f.quantidade}</td><td class="num">${r.entradas.total ? pctN((f.valor / r.entradas.total) * 100) : ""}</td><td class="num"><b>${moeda(f.valor)}</b></td></tr>`).join("")}
      ${r.entradas.recebimentos.map((f) => `<tr><td>Recebimento de fiado · ${esc(f.nome)}</td><td class="num">${f.quantidade}</td><td class="num">${r.entradas.total ? pctN((f.valor / r.entradas.total) * 100) : ""}</td><td class="num"><b>${moeda(f.valor)}</b></td></tr>`).join("")}
      ${r.entradas.formas.length || r.entradas.recebimentos.length ? "" : `<tr><td colspan="4">Nenhuma entrada ${nomePeriodo()}</td></tr>`}
    </tbody><tfoot><tr class="fech-total"><td>Total das entradas</td><td></td><td></td><td class="num">${moeda(r.entradas.total)}</td></tr></tfoot></table>`;
  const saidasAgrupadas = `<table><tbody>${r.saidas.grupos.map((s) => `<tr><td>${esc(s.grupo)}</td><td class="num">${moeda(s.total)}</td></tr>`).join("") || `<tr><td colspan="2">Nenhuma saída</td></tr>`}
      <tr class="fech-total"><td>Total</td><td class="num">${moeda(r.saidas.total)}</td></tr></tbody></table>`;
  const html = `<div class="fech-folha fech-pro${ehLongo() ? " fech-mes" : ""}">
    <section class="fech-pagina">
      <header class="fech-cab">
        <div><strong>${esc(loja.nome || "Madeireira")}</strong>${contato ? `<span>${esc(contato)}</span>` : ""}</div>
        <div class="fech-cab-dir"><b>${esc(titulo)}</b><span>${esc(quando)}</span><small>Impresso em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</small></div>
      </header>
      <div class="fech-quadros fech-quadros-4">
        <div><span>Vendeu</span><strong>${moeda(q.vendido)}</strong><small>${q.pedidos} pedido(s)${q.pedidos ? ` · média ${moeda(q.ticketMedio)}` : ""}</small></div>
        <div><span>Entrou no caixa</span><strong>${moeda(q.entrou)}</strong><small>${q.cartaoACair ? `${moeda(q.cartaoACair)} de cartão a cair` : "gaveta, Bradesco e PicPay"}</small></div>
        <div><span>Saiu</span><strong>${moeda(q.saiu)}</strong><small>pago ${esc(nomePeriodo())}</small></div>
        <div><span>Madeira que saiu</span><strong>${rm ? `${m3n(rm.f.m3Total)} m³` : "—"}</strong><small>Fiado vendido ${moeda(q.fiadoVendido)} · recebido ${moeda(q.recebidoFiado)}</small></div>
      </div>
      ${partes.contas ? `<h3>Movimento por conta</h3>
      <table><thead><tr><th>Conta</th><th class="num">+ Entradas</th><th class="num">− Saídas</th><th class="num">± Transf.</th><th class="num">= Movimento</th><th class="num">Cartão a cair</th></tr></thead>
        <tbody>${r.contas.porConta.map((c) => `<tr><td>${esc(c.nome)}</td><td class="num">${moeda(c.entradas)}</td><td class="num">${moeda(c.saidas)}</td><td class="num">${moeda(c.transferencias)}</td><td class="num"><b>${moeda(c.movimento)}</b></td><td class="num">${moeda(c.cartaoACair)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${moeda(r.contas.total.entradas)}</td><td class="num">${moeda(r.contas.total.saidas)}</td><td class="num">${moeda(r.contas.total.transferencias)}</td><td class="num"><b>${moeda(r.contas.total.movimento)}</b></td><td class="num">${moeda(r.contas.total.cartaoACair)}</td></tr></tfoot></table>
      ${ehPeriodo() ? "" : `<p class="fech-gaveta">Gaveta: ${g ? `esperado ${moeda(g.esperado)} × contado ${moeda(g.contado)} → ${g.bateu ? "bateu" : `${g.diferenca < 0 ? "faltou" : "sobrou"} ${moeda(Math.abs(g.diferenca))}`}` : "contagem não feita · contado: ______________"}</p>`}` : ""}
      ${partes.entradas || partes.saidas ? `<div class="fech-colunas">
        ${partes.entradas ? `<div><h3>Entradas por forma</h3>${entradasHtmlImp}</div>` : ""}
        ${partes.saidas ? `<div><h3>Saídas por categoria</h3>${rm ? saidasCategoriaHtml(rm, true) : saidasAgrupadas}</div>` : ""}
      </div>` : ""}
      ${partes.madeira && rm ? `<h3>Madeira que saiu (m³ por madeira)</h3>${madeiraHtml(rm, true)}` : ""}
      ${comCusto ? `<p class="fech-resultado">Resultado (controle interno): vendas ${moeda(r.resultado.vendas)} − custo das vendas ${moeda(r.resultado.cmv)} = lucro bruto <b>${moeda(r.resultado.lucroBruto)}</b> (margem ${pct(r.resultado.margemPct)})</p>` : ""}
      ${listaJunto ? listaHtmlImp : ""}
      <div class="fech-conferido">Conferido por: ________________________________ &nbsp;&nbsp; Data: ____/____/______
        <small>Relatório gerencial de controle interno. Não substitui a contabilidade oficial.</small></div>
    </section>
    ${partes.meses && (ehAno() || ehPer() || mesComPeriodo()) && mesesDoPeriodo().length > 1 ? `<section class="fech-pagina fech-lista">
      <header class="fech-cab"><div><strong>${esc(loja.nome || "Madeireira")}</strong></div><div class="fech-cab-dir"><b>${esc(titulo)} · mês a mês</b><span>${esc(quando)}</span></div></header>
      <h3>Mês a mês</h3>${mesAMesHtml(true)}</section>` : ""}
    ${partes.lista && lista.length > LISTA_CABE ? `<section class="fech-pagina fech-lista">${listaHtmlImp}</section>` : ""}
  </div>`;
  const el = $("impressao-via");
  el.innerHTML = html;
  const folha = document.createElement("style");
  folha.textContent = "@page { size: A4; margin: 0; }";
  document.head.appendChild(folha);
  document.body.classList.add("imprimindo-via");
  window.print();
  document.body.classList.remove("imprimindo-via");
  folha.remove();
}

window.ResumoDia = {
  render,
  // Relatórios sempre abre no dia de hoje
  irParaHoje() { estado.de = estado.ate = hoje(); estado.periodo = false; estado.mes = hoje().slice(0, 7); },
};
