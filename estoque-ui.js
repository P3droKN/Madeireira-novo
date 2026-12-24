// Aba Estoque (dono e gerente): Panorama (mês, período ou mês a mês), Contagens e entradas (importar a planilha
// de estoque e lançar a madeira que chegou) e Fechamento do mês (m³ vendido por madeira e despesas conta por conta,
// com impressão A4). Os números vêm prontos do servidor (/api/estoque e /api/fechamento).
import { lerPlanilhaDeEstoque, m3De, nomeMadeira, POLEGADA_CM } from "./lib/estoque.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (casas) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const m3 = (v) => (v == null ? "—" : `${nf(3).format(v)} m³`);
const m3n = (v) => (v == null ? "—" : nf(3).format(v));
const metros = (v) => (v == null ? "—" : `${nf(1).format(v)} m`);
const moeda = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
const dataBR = (d) => (d ? d.split("-").reverse().join("/") : "");
const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMes = (m) => `${NOMES_MES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const ultimoDia = (mes) => { const [a, m] = mes.split("-").map(Number); return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const somarMeses = (mes, n) => { const [a, m] = mes.split("-").map(Number); const d = new Date(Date.UTC(a, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const sinal = (v) => (v > 0.00005 ? "+" : "");
const api = (...a) => window.api(...a);

const estado = { sub: "panorama", visao: "mes", mes: hoje().slice(0, 7), de: `${hoje().slice(0, 7)}-01`, ate: hoje(), dados: null, abertas: new Set(), importacao: null, madeirasConhecidas: [] };

// ---------- Estrutura ----------

function montar() {
  const raiz = $("tab-estoque");
  if (!raiz || raiz.dataset.montado) return;
  raiz.dataset.montado = "1";
  raiz.innerHTML = `
    <nav class="subtabs" aria-label="Estoque">
      <button class="subtab ativo" data-est-sub="panorama">Panorama</button>
      <button class="subtab" data-est-sub="registros">Contagens e entradas</button>
      <button class="subtab" data-est-sub="fechamento">Fechamento do mês</button>
    </nav>
    <div class="est-ensaio" id="est-ensaio" hidden></div>
    <section class="glass-panel" id="est-panorama"></section>
    <section class="glass-panel" id="est-registros" hidden></section>
    <section class="glass-panel" id="est-fechamento" hidden></section>`;
  raiz.querySelectorAll("[data-est-sub]").forEach((b) => b.addEventListener("click", () => trocarSub(b.dataset.estSub)));
  if (!window.MODO_FUNC) mostrarEnsaio();
}

// ---------- Ensaio: dados de exemplo (o servidor recusa na produção; lá o quadro nem aparece) ----------

async function mostrarEnsaio() {
  const box = $("est-ensaio");
  let st;
  try { st = await api("/api/exemplo"); } catch { return; }
  if (!st.permitido) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<span>🧪 <b>Ensaio</b> · ${st.quantidade ? `há ${st.quantidade} lançamentos de exemplo (código EX-)` : "dados de mentira para ver o Estoque e o Relatório do mês com números"}</span>
    <button type="button" class="btn-icon" id="est-ex-criar">${st.quantidade ? "Refazer dados de exemplo" : "Colocar dados de exemplo"}</button>
    ${st.quantidade ? '<button type="button" class="btn-icon item-perigo" id="est-ex-apagar">Apagar dados de exemplo</button>' : ""}`;
  $("est-ex-criar").addEventListener("click", async (e) => {
    if (!confirm("Colocar dados de exemplo no ensaio? Entram uma contagem, compras, vendas de várias madeiras e despesas do mês passado e deste mês, todos com o código EX-. O que já existe no ensaio continua.")) return;
    e.target.disabled = true; e.target.textContent = "Colocando…";
    try {
      const r = await api("/api/exemplo", { method: "POST", timeoutMs: 120000 });
      await window.Caixa?.recarregar?.();
      alert(`Pronto: ${r.vendas} vendas, ${r.lancamentos - r.vendas} despesas e ${r.registros} registros de estoque de exemplo. Veja o Estoque e Relatórios › Mês.`);
    } catch (err) { alert(`Não foi possível: ${err.message}`); }
    mostrarEnsaio(); trocarSub(estado.sub);
  });
  $("est-ex-apagar")?.addEventListener("click", async (e) => {
    if (!confirm("Apagar todos os dados de exemplo (código EX-)? O resto do ensaio fica como está.")) return;
    e.target.disabled = true;
    try { const r = await api("/api/exemplo", { method: "DELETE" }); await window.Caixa?.recarregar?.(); alert(`${r.apagados} registros de exemplo apagados.`); }
    catch (err) { alert(`Não foi possível: ${err.message}`); }
    mostrarEnsaio(); trocarSub(estado.sub);
  });
}

function trocarSub(sub) {
  estado.sub = sub;
  document.querySelectorAll("[data-est-sub]").forEach((b) => b.classList.toggle("ativo", b.dataset.estSub === sub));
  for (const s of ["panorama", "registros", "fechamento"]) $(`est-${s}`).hidden = s !== sub;
  if (sub === "panorama") abrirPanorama();
  if (sub === "registros") abrirRegistros();
  if (sub === "fechamento") abrirFechamento();
}

// ---------- Panorama ----------

function periodoAtual() {
  if (estado.visao === "mes") return { de: `${estado.mes}-01`, ate: estado.mes === hoje().slice(0, 7) ? hoje() : ultimoDia(estado.mes) };
  return { de: estado.de, ate: estado.ate };
}

async function abrirPanorama() {
  const el = $("est-panorama");
  el.innerHTML = `
    <div class="painel-titulo"><h2>Panorama do estoque</h2>
      <div class="painel-acoes"><button type="button" class="btn-icon" id="est-pan-imprimir">🖨 Imprimir</button></div></div>
    <div class="est-barra">
      <div class="segmentado" id="est-visao">
        <label><input type="radio" name="est-visao" value="mes" ${estado.visao === "mes" ? "checked" : ""}><span>Mês</span></label>
        <label><input type="radio" name="est-visao" value="periodo" ${estado.visao === "periodo" ? "checked" : ""}><span>Período</span></label>
        <label><input type="radio" name="est-visao" value="meses" ${estado.visao === "meses" ? "checked" : ""}><span>Mês a mês</span></label>
      </div>
      <div class="est-filtro" id="est-filtro"></div>
    </div>
    <div id="est-pan-conteudo"><p class="texto-suave">Carregando…</p></div>`;
  el.querySelectorAll('input[name="est-visao"]').forEach((r) => r.addEventListener("change", () => { estado.visao = r.value; abrirPanorama(); }));
  $("est-pan-imprimir").addEventListener("click", () => imprimir($("est-pan-conteudo").innerHTML, tituloPanorama()));
  const f = $("est-filtro");
  if (estado.visao === "mes") {
    f.innerHTML = `<button type="button" class="btn-icon mini" id="est-mes-ant">◀</button><input type="month" id="est-mes" value="${estado.mes}"><button type="button" class="btn-icon mini" id="est-mes-prox">▶</button>`;
    $("est-mes").addEventListener("change", (e) => { if (e.target.value) { estado.mes = e.target.value; carregarPanorama(); } });
    $("est-mes-ant").addEventListener("click", () => { estado.mes = somarMeses(estado.mes, -1); $("est-mes").value = estado.mes; carregarPanorama(); });
    $("est-mes-prox").addEventListener("click", () => { estado.mes = somarMeses(estado.mes, 1); $("est-mes").value = estado.mes; carregarPanorama(); });
  } else if (estado.visao === "periodo") {
    f.innerHTML = `<label>De <input type="date" id="est-de" value="${estado.de}"></label><label>até <input type="date" id="est-ate" value="${estado.ate}"></label>`;
    for (const id of ["est-de", "est-ate"]) $(id).addEventListener("change", () => { estado.de = $("est-de").value; estado.ate = $("est-ate").value; if (estado.de && estado.ate) carregarPanorama(); });
  } else {
    if (!estado.mesesAte) { estado.mesesAte = hoje().slice(0, 7); estado.mesesDe = somarMeses(estado.mesesAte, -5); }
    f.innerHTML = `<label>De <input type="month" id="est-mdes" value="${estado.mesesDe}"></label><label>até <input type="month" id="est-mate" value="${estado.mesesAte}"></label>`;
    for (const id of ["est-mdes", "est-mate"]) $(id).addEventListener("change", () => { estado.mesesDe = $("est-mdes").value; estado.mesesAte = $("est-mate").value; if (estado.mesesDe && estado.mesesAte) carregarPanorama(); });
  }
  carregarPanorama();
}

const tituloPanorama = () => (estado.visao === "mes" ? `Estoque de madeira: ${nomeMes(estado.mes)}`
  : estado.visao === "periodo" ? `Estoque de madeira: ${dataBR(estado.de)} a ${dataBR(estado.ate)}`
  : `Estoque de madeira mês a mês: ${nomeMes(estado.mesesDe)} a ${nomeMes(estado.mesesAte)}`);

async function carregarPanorama() {
  const box = $("est-pan-conteudo");
  box.innerHTML = '<p class="texto-suave">Carregando…</p>';
  try {
    if (estado.visao === "meses") return await carregarMesAMes(box);
    const { de, ate } = periodoAtual();
    if (de > ate) { box.innerHTML = '<p class="aviso aviso-alerta">A data inicial é depois da final.</p>'; return; }
    const d = await api(`/api/estoque?de=${de}&ate=${ate}`);
    estado.dados = d;
    estado.madeirasConhecidas = [...new Set(d.panorama.madeiras.map((m) => m.madeira))];
    box.innerHTML = htmlPanorama(d.panorama, d.registros);
    carregarPanoramaLigar(box, d);
  } catch (e) {
    box.innerHTML = `<p class="aviso aviso-erro">Não foi possível carregar o estoque: ${esc(e.message)}</p>`;
  }
}
function carregarPanoramaLigar(box, d) {
  box.querySelectorAll("[data-est-abrir]").forEach((tr) => tr.addEventListener("click", () => {
    const k = tr.dataset.estAbrir;
    estado.abertas.has(k) ? estado.abertas.delete(k) : estado.abertas.add(k);
    box.innerHTML = htmlPanorama(d.panorama, d.registros);
    carregarPanoramaLigar(box, d);
  }));
}

function htmlPanorama(p, registros) {
  const temContagem = (registros || []).some((r) => r.tipo === "contagem" && !r.excluido);
  const semContagem = temContagem ? "" : `<p class="aviso aviso-alerta">Ainda não há contagem de estoque. Vá em <b>Contagens e entradas</b> e importe a planilha da contagem: ela vira o estoque inicial. Até lá, o panorama mostra só o que foi vendido.</p>`;
  if (!temContagem && !p.madeiras.length) return semContagem;
  // Sem contagem a madeira não tem estoque conhecido: "—" (nada de negativo inventado); a 1ª contagem é o ponto de partida
  const tem = (x, conhecida) => (conhecida ? m3n(x) : "—");
  const ajusteCel = (x) => [x.contagemInicial ? `<span class="texto-suave">1ª contagem</span> ${m3n(x.contagemInicial)}` : "", x.ajustes ? sinal(x.ajustes) + m3n(x.ajustes) : ""].filter(Boolean).join("<br>") || "—";
  const linhas = p.madeiras.map((m) => {
    const aberta = estado.abertas.has(m.madeira);
    const negativo = m.conhecida && m.fim < -0.0005;
    const principal = `<tr class="est-linha${negativo ? " est-negativo" : ""}" data-est-abrir="${esc(m.madeira)}" title="Clique para ver por seção">
      <td><span class="est-seta">${aberta ? "▾" : "▸"}</span> <b>${esc(m.madeira)}</b>${m.conhecida ? "" : ' <span class="selo-suave">sem contagem</span>'}</td>
      <td class="num">${tem(m.inicio, m.conhecidaInicio)}</td><td class="num">${m.entradas ? "+" + m3n(m.entradas) : "—"}</td>
      <td class="num">${m.vendas ? "−" + m3n(m.vendas) : "—"}</td><td class="num">${ajusteCel(m)}</td>
      <td class="num"><b>${tem(m.fim, m.conhecida)}</b></td><td class="texto-suave">${m.ultimaContagem ? dataBR(m.ultimaContagem) : "—"}</td></tr>`;
    if (!aberta) return principal;
    const secoes = m.secoes.map((s) => `<tr class="est-secao"><td>${esc(s.rotulo)}</td><td class="num">${tem(s.inicio, m.conhecidaInicio)}</td>
      <td class="num">${s.entradas ? "+" + m3n(s.entradas) : "—"}</td><td class="num">${s.vendas ? "−" + m3n(s.vendas) : "—"}</td>
      <td class="num">${ajusteCel(s)}</td><td class="num">${tem(s.fim, m.conhecida)}</td><td class="texto-suave">${m.conhecida && s.metrosFim ? metros(s.metrosFim) + " lin." : ""}</td></tr>`).join("");
    return principal + secoes;
  }).join("");
  const t = p.totais;
  const negativos = p.madeiras.filter((m) => m.conhecida && m.fim < -0.0005);
  const av = p.avisos;
  return `${semContagem}
    <div class="est-total-geral">
      <div><span>Total no estoque${p.ate ? ` em ${dataBR(p.ate)}` : ""}</span><b>${m3(t.fim)}</b></div>
      <small>${t.contagemInicial ? `1ª contagem ${m3n(t.contagemInicial)} · ` : `Início ${m3(t.inicio)} · `}entrou +${m3n(t.entradas)} · vendido −${m3n(t.vendas)}${t.ajustes ? ` · ajuste de contagem ${sinal(t.ajustes)}${m3n(t.ajustes)}` : ""}</small>
      ${t.semContagem.length ? `<small>Fora do total, sem contagem ainda: ${t.semContagem.map(esc).join(", ")} (só as vendas aparecem).</small>` : ""}
    </div>
    <h3>Cada madeira</h3>
    <div class="est-madeiras">
      ${p.madeiras.map((m) => {
        const pct = m.conhecida && t.fim > 0 && m.fim > 0 ? (m.fim / t.fim) * 100 : 0;
        return `<div class="est-madeira${m.conhecida && m.fim < -0.0005 ? " est-negativo" : ""}${m.conhecida ? "" : " est-sem-contagem"}">
          <div class="est-madeira-topo"><strong>${esc(m.madeira)}</strong>${m.conhecida ? "" : '<span class="selo-suave">sem contagem</span>'}</div>
          <b>${m.conhecida ? m3(m.fim) : "—"}</b>
          <div class="est-barra-pct" aria-hidden="true"><i style="width:${Math.min(100, pct).toFixed(1)}%"></i></div>
          <small>${pct ? `${nf(1).format(pct)}% do estoque · ` : ""}${m.vendas ? `vendeu ${m3n(m.vendas)}` : "nada vendido"}${m.entradas ? ` · entrou ${m3n(m.entradas)}` : ""}${m.conhecida ? "" : " · conte para saber quanto tem"}</small>
        </div>`;
      }).join("")}
    </div>
    <h3>Detalhe por madeira e seção <span class="texto-suave">(clique na madeira para abrir as medidas)</span></h3>
    <div class="table-container"><table class="tabela-fin tabela-estoque">
      <thead><tr><th>Madeira</th><th class="num">Início (m³)</th><th class="num">Entrou</th><th class="num">Vendido</th><th class="num">Contagem</th><th class="num">Tem (m³)</th><th>Última contagem</th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="7" class="texto-suave">Nada no período.</td></tr>'}</tbody>
      <tfoot><tr class="dre-total est-total-linha"><td>Total no estoque</td><td class="num">${m3n(t.inicio)}</td><td class="num">${m3n(t.entradas)}</td><td class="num">${m3n(t.vendas)}</td><td class="num">${ajusteCel(t)}</td><td class="num">${m3n(t.fim)}</td><td></td></tr></tfoot>
    </table></div>
    ${negativos.length ? `<p class="aviso aviso-alerta">Estoque negativo em ${negativos.map((m) => esc(m.madeira)).join(", ")}: saiu mais do que a contagem tinha. Lance a entrada da compra que faltou ou faça uma nova contagem.</p>` : ""}
    ${av.vendasSemItens.n ? `<p class="texto-suave">⚠ ${av.vendasSemItens.n} venda(s) sem itens no período (${moeda(av.vendasSemItens.valor)}): sem a medida, não saem do estoque nem entram no m³.</p>` : ""}
    ${av.outrosProdutos.length ? `<p class="texto-suave">Outros produtos vendidos (não contam em m³): ${av.outrosProdutos.map((o) => `${esc(o.material)} ${nf(o.unidade === "m²" ? 2 : 0).format(o.quantidade)} ${esc(o.unidade || "")}`).join(" · ")}.</p>` : ""}
    <p class="nota-gerencial">Ajuste contagem = diferença entre o que o sistema esperava e o que a contagem achou. Medidas em polegadas: 1" = ${String(POLEGADA_CM).replace(".", ",")} cm. A contagem vale no fim do dia dela.</p>`;
}

async function carregarMesAMes(box) {
  if (estado.mesesDe > estado.mesesAte) { box.innerHTML = '<p class="aviso aviso-alerta">O primeiro mês é depois do último.</p>'; return; }
  const meses = [];
  for (let m = estado.mesesDe; m <= estado.mesesAte && meses.length < 12; m = somarMeses(m, 1)) meses.push(m);
  const respostas = await Promise.all(meses.map((m) => api(`/api/estoque?de=${m}-01&ate=${m === hoje().slice(0, 7) ? hoje() : ultimoDia(m)}`)));
  const nomes = [...new Set(respostas.flatMap((r) => r.panorama.madeiras.map((x) => x.madeira)))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const valor = (i, nome, campo) => {
    const x = respostas[i].panorama.madeiras.find((y) => y.madeira === nome);
    if (campo === "fim" && x && !x.conhecida) return null; // sem contagem: estoque desconhecido
    return x?.[campo] ?? 0;
  };
  const cab = `<tr><th>Madeira</th>${meses.map((m) => `<th class="num">${NOMES_MES[Number(m.slice(5)) - 1].slice(0, 3)}/${m.slice(2, 4)}</th>`).join("")}</tr>`;
  const tabela = (campo, total) => `<div class="table-container"><table class="tabela-fin tabela-estoque"><thead>${cab}</thead><tbody>
    ${nomes.map((n) => `<tr><td>${esc(n)}</td>${meses.map((_, i) => `<td class="num">${valor(i, n, campo) == null ? '<span class="texto-suave">s/ contagem</span>' : valor(i, n, campo) ? m3n(valor(i, n, campo)) : "—"}</td>`).join("")}</tr>`).join("")}
    </tbody><tfoot><tr class="dre-total"><td>Total</td>${respostas.map((r) => `<td class="num">${m3n(r.panorama.totais[total])}</td>`).join("")}</tr></tfoot></table></div>`;
  box.innerHTML = `
    <h3>Vendido por mês (m³)</h3>${tabela("vendas", "vendas")}
    <h3>Entrou por mês (m³)</h3>${tabela("entradas", "entradas")}
    <h3>Estoque no fim de cada mês (m³)</h3>${tabela("fim", "fim")}
    <p class="nota-gerencial">Para planejar as compras: compare o vendido de cada mês com o estoque que sobra. Até 12 meses por vez.</p>`;
}

// ---------- Contagens e entradas ----------

async function abrirRegistros() {
  const el = $("est-registros");
  el.innerHTML = `
    <div class="painel-titulo"><h2>Contagens e entradas</h2></div>
    <div class="est-dois">
      <div class="est-bloco">
        <h3>📋 Importar contagem (planilha)</h3>
        <p class="texto-suave">A planilha de estoque (.xls ou .xlsx), uma aba por madeira. A contagem substitui o estoque das madeiras que ela traz, inclusive as que vierem zeradas.</p>
        <input type="file" id="est-arquivo" accept=".xls,.xlsx">
        <div id="est-importacao"></div>
      </div>
      <div class="est-bloco">
        <h3>🚚 Entrada de madeira (compra)</h3>
        <p class="texto-suave">A madeira que chegou, nas medidas da planilha (cm e metros). O valor da compra continua no Caixa.</p>
        <div id="est-entrada"></div>
      </div>
    </div>
    <h3>Registros</h3>
    <div id="est-lista"><p class="texto-suave">Carregando…</p></div>`;
  $("est-arquivo").addEventListener("change", (e) => importarArquivo(e.target.files[0]));
  montarEntrada();
  carregarLista();
}

async function carregarLista() {
  const box = $("est-lista");
  try {
    const d = await api(`/api/estoque?de=${hoje().slice(0, 7)}-01&ate=${hoje()}`);
    estado.madeirasConhecidas = [...new Set([...estado.madeirasConhecidas, ...d.panorama.madeiras.map((m) => m.madeira), ...d.registros.flatMap((r) => r.madeiras.map((m) => m.madeira))])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const dl = $("est-madeiras-lista");
    if (dl) dl.innerHTML = estado.madeirasConhecidas.map((m) => `<option value="${esc(m)}">`).join("");
    const regs = d.registros;
    if (!regs.length) { box.innerHTML = '<p class="texto-suave">Nenhuma contagem nem entrada ainda.</p>'; return; }
    box.innerHTML = `<div class="table-container"><table class="tabela-fin"><thead><tr><th>Data</th><th>Tipo</th><th>Madeiras</th><th class="num">Peças</th><th class="num">m³</th><th>Lançado por</th><th></th></tr></thead><tbody>
      ${regs.map((r) => `<tr class="${r.excluido ? "est-excluido" : ""}"><td>${dataBR(r.data)}</td><td>${r.tipo === "contagem" ? "📋 Contagem" : "🚚 Entrada"}${r.fornecedor ? `<br><span class="texto-suave">${esc(r.fornecedor)}</span>` : ""}${r.excluido ? '<br><span class="texto-suave">excluído</span>' : ""}</td>
        <td>${r.madeiras.map((m) => `${esc(m.madeira)} <span class="texto-suave">${m3n(m.m3)}</span>`).join("<br>")}</td>
        <td class="num">${nf(0).format(r.pecas)}</td><td class="num">${m3n(r.m3)}</td><td class="texto-suave">${esc(r.por)}${r.obs ? `<br>${esc(r.obs)}` : ""}</td>
        <td>${r.excluido ? "" : `<button type="button" class="btn-icon mini" data-est-ver="${esc(r.id)}">Ver</button> <button type="button" class="btn-icon mini item-perigo" data-est-excluir="${esc(r.id)}">Excluir</button>`}</td></tr>
        <tr hidden id="est-itens-${esc(r.id)}"><td colspan="7"></td></tr>`).join("")}
      </tbody></table></div>`;
    box.querySelectorAll("[data-est-ver]").forEach((b) => b.addEventListener("click", () => verRegistro(b.dataset.estVer)));
    box.querySelectorAll("[data-est-excluir]").forEach((b) => b.addEventListener("click", () => excluirRegistro(b.dataset.estExcluir)));
  } catch (e) {
    box.innerHTML = `<p class="aviso aviso-erro">Não foi possível carregar: ${esc(e.message)}</p>`;
  }
}

async function verRegistro(id) {
  const tr = $(`est-itens-${id}`);
  if (!tr.hidden) { tr.hidden = true; return; }
  tr.hidden = false;
  tr.firstElementChild.innerHTML = '<span class="texto-suave">Carregando…</span>';
  try {
    const { registro: r } = await api(`/api/estoque?id=${encodeURIComponent(id)}`);
    const linhas = [...r.itens].sort((a, b) => a.madeira.localeCompare(b.madeira, "pt-BR") || a.esp - b.esp || a.larg - b.larg || a.comp - b.comp);
    tr.firstElementChild.innerHTML = `<div class="table-container est-itens"><table class="tabela-fin"><thead><tr><th>Madeira</th><th>Produto</th><th>Seção (cm)</th><th class="num">Comprimento</th><th class="num">Peças</th><th class="num">m³</th></tr></thead><tbody>
      ${linhas.map((i) => `<tr><td>${esc(i.madeira)}</td><td class="texto-suave">${esc(i.produto)}</td><td>${nf(1).format(i.esp)} × ${nf(1).format(i.larg)}</td><td class="num">${nf(2).format(i.comp)} m</td><td class="num">${i.pecas}</td><td class="num">${m3n(m3De(i.esp, i.larg, i.comp, i.pecas))}</td></tr>`).join("")}
      </tbody></table></div>`;
  } catch (e) {
    tr.firstElementChild.innerHTML = `<span class="aviso aviso-erro">${esc(e.message)}</span>`;
  }
}

async function excluirRegistro(id) {
  if (!confirm("Excluir este registro de estoque? Ele sai das contas (fica guardado como excluído).")) return;
  try { await api(`/api/estoque?id=${encodeURIComponent(id)}`, { method: "DELETE" }); carregarLista(); }
  catch (e) { alert(`Não foi possível excluir: ${e.message}`); }
}

// Leitor de planilhas (SheetJS), carregado só quando importa
let carregandoXlsx = null;
function carregarXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return (carregandoXlsx ||= new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = "vendor/xlsx.full.min.js";
    s.onload = () => ok(window.XLSX);
    s.onerror = () => { carregandoXlsx = null; falha(new Error("não carregou o leitor de planilhas")); };
    document.head.appendChild(s);
  }));
}

async function importarArquivo(arquivo) {
  const box = $("est-importacao");
  if (!arquivo) return;
  box.innerHTML = '<p class="texto-suave">Lendo a planilha…</p>';
  try {
    const XLSX = await carregarXlsx();
    const wb = XLSX.read(await arquivo.arrayBuffer(), { type: "array" });
    const abas = wb.SheetNames.map((nome) => ({ nome, linhas: XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: null }) }));
    const p = lerPlanilhaDeEstoque(abas);
    if (!p.abas.length) { box.innerHTML = '<p class="aviso aviso-erro">Nenhuma aba no formato da planilha de estoque (linha "CM" com espessura e largura, comprimentos e "LINEAR").</p>'; return; }
    estado.importacao = { ...p, arquivo: arquivo.name };
    const porMadeira = {};
    for (const a of p.abas) porMadeira[a.madeira] = (porMadeira[a.madeira] || 0) + a.m3;
    box.innerHTML = `
      <div class="table-container"><table class="tabela-fin"><thead><tr><th>Aba</th><th>Madeira</th><th class="num">Peças</th><th class="num">m³</th><th class="num">Planilha</th></tr></thead><tbody>
        ${p.abas.map((a) => `<tr><td class="texto-suave">${esc(a.aba)}</td><td>${esc(a.madeira)}</td><td class="num">${nf(0).format(a.pecas)}</td><td class="num">${m3n(a.m3)}</td>
          <td class="num">${!a.pecas ? '<span class="texto-suave">vazia</span>' : a.m3Planilha == null ? "—" : Math.abs(a.m3Planilha - a.m3) < 0.001 ? '<span class="texto-suave">confere</span>' : `<span class="texto-perigo">${m3n(a.m3Planilha)}</span>`}</td></tr>`).join("")}
      </tbody><tfoot><tr class="dre-total"><td colspan="2">Total</td><td class="num">${nf(0).format(p.pecas)}</td><td class="num">${m3n(p.m3)}</td><td></td></tr></tfoot></table></div>
      <p class="texto-suave">Por madeira: ${Object.entries(porMadeira).map(([m, v]) => `${esc(m)} ${m3n(v)}`).join(" · ")}</p>
      ${p.avisos.map((a) => `<p class="aviso aviso-alerta">${esc(a)}</p>`).join("")}
      ${p.abas.some((a) => !a.pecas) ? `<p class="texto-suave">Abas vazias (${p.abas.filter((a) => !a.pecas).map((a) => esc(a.madeira)).join(", ")}) não zeram o estoque: essas madeiras ficam como "sem contagem" até serem contadas.</p>` : ""}
      <div class="form-group"><label for="est-cont-data">Data da contagem</label><input type="date" id="est-cont-data" value="${esc(p.data || hoje())}" max="${hoje()}">
        <span class="texto-suave">${p.data ? `A planilha diz ${dataBR(p.data)}. Corrija se a contagem foi em outro dia.` : "A planilha não tem data: informe o dia da contagem."}</span></div>
      <button type="button" class="btn-primary" id="est-cont-salvar">Salvar contagem (${m3(p.m3)})</button>`;
    $("est-cont-salvar").addEventListener("click", salvarContagem);
  } catch (e) {
    box.innerHTML = `<p class="aviso aviso-erro">Não foi possível ler a planilha: ${esc(e.message)}</p>`;
  }
}

async function salvarContagem() {
  const imp = estado.importacao;
  const data = $("est-cont-data").value;
  if (!imp || !data) return alert("Informe a data da contagem.");
  const botao = $("est-cont-salvar");
  botao.disabled = true;
  try {
    await api("/api/estoque", { method: "POST", body: { registro: {
      tipo: "contagem", data, obs: `Planilha ${imp.arquivo}`.slice(0, 300),
      madeiras: [...new Set(imp.abas.map((a) => a.madeira))],
      itens: imp.itens,
    } } });
    estado.importacao = null;
    $("est-importacao").innerHTML = `<p class="aviso">✓ Contagem de ${dataBR(data)} salva: ${m3(imp.m3)}. Ela é o estoque destas madeiras a partir de agora.</p>`;
    $("est-arquivo").value = "";
    carregarLista();
  } catch (e) {
    botao.disabled = false;
    alert(`Não foi possível salvar: ${e.message}`);
  }
}

function linhaEntrada() {
  return `<tr class="est-ent-linha">
    <td><input list="est-madeiras-lista" class="est-ent-madeira" placeholder="Ex.: Cambará"></td>
    <td><input type="number" class="est-ent-esp" step="0.1" min="0" inputmode="decimal" placeholder="5"></td>
    <td><input type="number" class="est-ent-larg" step="0.1" min="0" inputmode="decimal" placeholder="10"></td>
    <td><input type="number" class="est-ent-comp" step="0.05" min="0" inputmode="decimal" placeholder="3,5"></td>
    <td><input type="number" class="est-ent-pecas" step="1" min="0" inputmode="numeric" placeholder="20"></td>
    <td class="num est-ent-m3">—</td><td><button type="button" class="btn-icon mini item-perigo est-ent-tirar" title="Tirar a linha">✕</button></td></tr>`;
}

function montarEntrada() {
  const box = $("est-entrada");
  box.innerHTML = `
    <datalist id="est-madeiras-lista">${estado.madeirasConhecidas.map((m) => `<option value="${esc(m)}">`).join("")}</datalist>
    <div class="est-ent-topo">
      <div class="form-group"><label for="est-ent-data">Data</label><input type="date" id="est-ent-data" value="${hoje()}" max="${hoje()}"></div>
      <div class="form-group"><label for="est-ent-forn">Fornecedor (opcional)</label><input id="est-ent-forn" maxlength="80"></div>
    </div>
    <div class="table-container"><table class="tabela-fin est-ent-tabela"><thead><tr><th>Madeira</th><th>Esp. (cm)</th><th>Larg. (cm)</th><th>Compr. (m)</th><th>Peças</th><th class="num">m³</th><th></th></tr></thead>
      <tbody id="est-ent-linhas">${linhaEntrada()}</tbody></table></div>
    <div class="aviso-acoes"><button type="button" class="btn-icon" id="est-ent-mais">+ Linha</button><span class="texto-suave" id="est-ent-total"></span></div>
    <div class="form-group"><label for="est-ent-obs">Observação (opcional)</label><input id="est-ent-obs" maxlength="300" placeholder="Ex.: nota 1234"></div>
    <button type="button" class="btn-primary" id="est-ent-salvar">Salvar entrada</button>`;
  const corpo = $("est-ent-linhas");
  $("est-ent-mais").addEventListener("click", () => { corpo.insertAdjacentHTML("beforeend", linhaEntrada()); });
  corpo.addEventListener("input", recalcularEntrada);
  corpo.addEventListener("click", (e) => {
    if (!e.target.classList.contains("est-ent-tirar")) return;
    if (corpo.children.length > 1) e.target.closest("tr").remove(); else corpo.innerHTML = linhaEntrada();
    recalcularEntrada();
  });
  $("est-ent-salvar").addEventListener("click", salvarEntrada);
}

function itensDaEntrada() {
  return [...document.querySelectorAll(".est-ent-linha")].map((tr) => ({
    tr,
    madeira: tr.querySelector(".est-ent-madeira").value.trim(),
    esp: Number(tr.querySelector(".est-ent-esp").value), larg: Number(tr.querySelector(".est-ent-larg").value),
    comp: Number(tr.querySelector(".est-ent-comp").value), pecas: Number(tr.querySelector(".est-ent-pecas").value),
  }));
}
function recalcularEntrada() {
  let total = 0;
  for (const i of itensDaEntrada()) {
    const v = i.esp > 0 && i.larg > 0 && i.comp > 0 && i.pecas > 0 ? m3De(i.esp, i.larg, i.comp, i.pecas) : null;
    i.tr.querySelector(".est-ent-m3").textContent = v == null ? "—" : m3n(v);
    total += v || 0;
  }
  $("est-ent-total").textContent = total ? `Total: ${m3(total)}` : "";
}

async function salvarEntrada() {
  const linhas = itensDaEntrada().filter((i) => i.madeira || i.esp || i.larg || i.comp || i.pecas);
  if (!linhas.length) return alert("Preencha pelo menos uma linha.");
  const ruim = linhas.find((i) => !i.madeira || !(i.esp > 0) || !(i.larg > 0) || !(i.comp > 0) || !(i.pecas > 0 && Number.isInteger(i.pecas)));
  if (ruim) { ruim.tr.classList.add("est-erro"); return alert("Complete a linha marcada: madeira, espessura e largura (cm), comprimento (m) e peças (número inteiro)."); }
  const botao = $("est-ent-salvar");
  botao.disabled = true;
  try {
    const r = await api("/api/estoque", { method: "POST", body: { registro: {
      tipo: "entrada", data: $("est-ent-data").value, fornecedor: $("est-ent-forn").value, obs: $("est-ent-obs").value,
      itens: linhas.map(({ madeira, esp, larg, comp, pecas }) => ({ madeira: nomeMadeira(madeira), esp, larg, comp, pecas })),
    } } });
    alert(`Entrada salva: ${m3(r.registro.m3)}.`);
    montarEntrada();
    carregarLista();
  } catch (e) {
    alert(`Não foi possível salvar: ${e.message}`);
  } finally {
    botao.disabled = false;
  }
}

// ---------- Fechamento do mês ----------

async function abrirFechamento() {
  const el = $("est-fechamento");
  if (!estado.mesFech) estado.mesFech = hoje().slice(0, 7);
  el.innerHTML = `
    <div class="painel-titulo"><h2>Fechamento do mês</h2>
      <div class="painel-acoes"><input type="month" id="est-fech-mes" value="${estado.mesFech}"><button type="button" class="btn-icon" id="est-fech-imprimir">🖨 Imprimir</button></div></div>
    <div id="est-fech-conteudo"><p class="texto-suave">Carregando…</p></div>`;
  $("est-fech-mes").addEventListener("change", (e) => { if (e.target.value) { estado.mesFech = e.target.value; carregarFechamento(); } });
  $("est-fech-imprimir").addEventListener("click", () => estado.fech && imprimir(htmlFechamento(estado.fech, true), `Fechamento de ${nomeMes(estado.fech.mes)}`));
  carregarFechamento();
}

async function carregarFechamento() {
  const box = $("est-fech-conteudo");
  box.innerHTML = '<p class="texto-suave">Carregando…</p>';
  try {
    estado.fech = await api(`/api/fechamento?mes=${estado.mesFech}`);
    box.innerHTML = htmlFechamento(estado.fech, false);
  } catch (e) {
    box.innerHTML = `<p class="aviso aviso-erro">Não foi possível carregar: ${esc(e.message)}</p>`;
  }
}

function htmlFechamento(f, impresso) {
  const parcial = f.mes === hoje().slice(0, 7) ? ` <span class="texto-suave">(mês em andamento, até ${dataBR(hoje())})</span>` : "";
  const madeiras = f.madeiras.length ? f.madeiras.map((m) => `
      <tr><td><b>${esc(m.madeira)}</b></td><td class="num"><b>${m3n(m.m3)}</b></td><td class="num">${metros(m.metros)}</td><td class="num">${m.pecas ? nf(0).format(m.pecas) : "—"}</td></tr>
      ${m.secoes.map((s) => `<tr class="dre-sub"><td>${esc(s.rotulo)}</td><td class="num">${m3n(s.m3)}</td><td class="num">${metros(s.metros)}</td><td class="num">${s.pecas ? nf(0).format(s.pecas) : "—"}</td></tr>`).join("")}`).join("")
    : '<tr><td colspan="4" class="texto-suave">Nenhuma madeira vendida com itens neste mês.</td></tr>';
  const linhaConta = (c) => `<tr><td>${esc(c.nome)} <span class="texto-suave">· ${esc(c.grupoNome)}</span></td><td class="num">${c.lancamentos}</td><td class="num"><b>${moeda(c.total)}</b></td></tr>
      ${c.descricoes.map((d) => `<tr class="dre-sub"><td>${esc(d.descricao)}</td><td></td><td class="num">${moeda(d.total)}</td></tr>`).join("")}`;
  return `
    ${impresso ? "" : `<h3>${esc(nomeMes(f.mes))}${parcial}</h3>`}
    <div class="est-cartoes">
      <div class="est-cartao"><span>Vendas</span><b>${moeda(f.vendas.total)}</b><small>${f.vendas.quantidade} venda(s)</small></div>
      <div class="est-cartao"><span>Madeira vendida</span><b>${m3(f.m3Total)}</b></div>
      <div class="est-cartao"><span>Despesas do mês</span><b>${moeda(f.totalDespesas)}</b></div>
    </div>
    <h3>Madeira vendida (m³)</h3>
    <div class="table-container"><table class="tabela-dre"><thead><tr><th>Madeira / seção</th><th class="num">m³</th><th class="num">Metros lineares</th><th class="num">Peças</th></tr></thead>
      <tbody>${madeiras}</tbody>
      <tfoot><tr class="dre-total"><td>Total</td><td class="num">${m3n(f.m3Total)}</td><td></td><td></td></tr></tfoot></table></div>
    ${f.outrosProdutos.length ? `<p class="texto-suave">Outros produtos vendidos (não contam em m³): ${f.outrosProdutos.map((o) => `${esc(o.material)} ${nf(o.unidade === "m²" ? 2 : 0).format(o.quantidade)} ${esc(o.unidade || "")}`).join(" · ")}.</p>` : ""}
    ${f.vendasSemItens.quantidade ? `<p class="texto-suave">⚠ ${f.vendasSemItens.quantidade} venda(s) sem itens (${moeda(f.vendasSemItens.valor)}): sem a medida, ficam fora do m³.</p>` : ""}
    <h3>Despesas do mês, conta por conta</h3>
    <div class="table-container"><table class="tabela-dre"><thead><tr><th>Conta</th><th class="num">Lançamentos</th><th class="num">Total</th></tr></thead>
      <tbody>${f.despesas.length ? f.despesas.map(linhaConta).join("") : '<tr><td colspan="3" class="texto-suave">Nenhuma despesa lançada neste mês.</td></tr>'}</tbody>
      <tfoot><tr class="dre-total"><td>Total das despesas</td><td></td><td class="num">${moeda(f.totalDespesas)}</td></tr></tfoot></table></div>
    ${f.aParte.length ? `<h3>Fora das despesas</h3>
    <div class="table-container"><table class="tabela-dre"><tbody>${f.aParte.map(linhaConta).join("")}</tbody>
      <tfoot><tr class="dre-total"><td>Total</td><td></td><td class="num">${moeda(f.totalAParte)}</td></tr></tfoot></table></div>
    <p class="texto-suave">Compra de madeira vira estoque; máquina, veículo e retirada do dono também não são despesa do mês.</p>` : ""}
    <p class="nota-gerencial">Relatório gerencial de controle interno. Despesas pela data de competência; o custo das mercadorias vendidas (CMV) fica no DRE. 1" = ${String(POLEGADA_CM).replace(".", ",")} cm.</p>`;
}

// ---------- Impressão (A4, numa moldura escondida: não abre janela nova) ----------

function imprimir(conteudo, titulo) {
  const loja = window.Caixa?.configFinanceiro?.impressao?.nome || "Madeireira";
  const quadro = document.createElement("iframe");
  quadro.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(quadro);
  const doc = quadro.contentDocument;
  doc.open();
  doc.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${esc(titulo)}</title><style>
    @page { size: A4; margin: 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; }
    h1 { font-size: 16px; margin: 0 0 2px; } h2 { font-size: 13px; color: #444; margin: 0 0 10px; font-weight: normal; }
    h3 { font-size: 12.5px; margin: 14px 0 4px; border-bottom: 1px solid #999; padding-bottom: 2px; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: 3px 5px; border-bottom: 1px solid #ddd; text-align: left; }
    th { font-size: 10px; text-transform: uppercase; color: #555; } .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr.dre-sub td:first-child { padding-left: 16px; color: #555; } tr.dre-total td { font-weight: bold; border-top: 1.5px solid #333; }
    .est-cartoes { display: flex; gap: 8px; } .est-cartao { flex: 1; border: 1px solid #bbb; border-radius: 6px; padding: 6px 8px; }
    .est-cartao span, .est-cartao small { display: block; color: #555; font-size: 10px; } .est-cartao b { font-size: 14px; }
    .texto-suave, .nota-gerencial { color: #555; font-size: 10px; } .aviso { border: 1px solid #c90; padding: 4px 6px; }
    .est-seta, .selo-suave { display: none; } .est-negativo td { color: #b00; }
    .est-total-geral { border: 1.5px solid #333; border-radius: 6px; padding: 6px 10px; margin-bottom: 6px; }
    .est-total-geral span, .est-total-geral small { display: block; color: #555; font-size: 10px; } .est-total-geral b { font-size: 18px; }
    .est-madeiras { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; } .est-madeira { border: 1px solid #bbb; border-radius: 6px; padding: 5px 7px; }
    .est-madeira > b { display: block; font-size: 13px; } .est-madeira small { color: #555; font-size: 9px; }
    .est-barra-pct { height: 4px; background: #eee; margin: 2px 0; } .est-barra-pct i { display: block; height: 100%; background: #333; }
    tr.est-secao td { color: #555; font-size: 10px; } tr.est-secao td:first-child { padding-left: 14px; }
  </style></head><body><h1>${esc(loja)}</h1><h2>${esc(titulo)} · impresso em ${new Date().toLocaleString("pt-BR")}</h2>${conteudo}</body></html>`);
  doc.close();
  setTimeout(() => { quadro.contentWindow.focus(); quadro.contentWindow.print(); setTimeout(() => quadro.remove(), 1000); }, 300);
}

// ---------- Entrada da aba ----------

window.Estoque = {
  abrir() { montar(); trocarSub(estado.sub); },
};
