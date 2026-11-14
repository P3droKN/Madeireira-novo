// Caixa › A receber (fiado): quanto cada cliente deve, atrasos, receber (total ou parcial),
// cobrar no WhatsApp; o cadastro fica em Clientes e Orçamentos › Clientes (aqui só o link "abrir ficha").
// Relatórios › A receber (para imprimir). "Sem prazo" é o cliente que acerta quando juntar (no código, contaCorrente).
import { contasAReceber, abertasDoCliente, textoCobrancaFiado } from "./lib/receber.js";
import { cheques } from "./lib/caixa.js";
import { linkWhatsApp, normalizarTelefone, somarDias } from "./lib/orcamentos.js";
import { criarEditorPagamentos } from "./pagamentos.js";
import { hojeSP } from "./lib/datas.js";
import { FORMAS_PADRAO } from "./lib/planoContas.js";
import { reciboHtml, reciboTexto, extratoHtml, extratoTexto } from "./lib/recibo.js";
import { lojaDaConfig } from "./lib/impressao.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const moeda = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
const dataBR = (d) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
const num = (v) => (v === "" || v == null ? null : Number(String(v).replace(",", ".")));
const C = () => window.Caixa;
const hoje = () => C()?.hoje() || hojeSP();
const centavos = (v) => Math.round(Number(v || 0) * 100);

const estado = { busca: "", quitados: false, ficha: null, verPagos: false, atual: null, editor: null, el: null };

// Trava o botão do formulário enquanto grava: clique duplo não lança duas vezes
const travar = (fn) => async (e) => {
  e.preventDefault();
  const botao = e.target.querySelector("button[type=submit]");
  if (botao?.disabled) return;
  if (botao) botao.disabled = true;
  try { await fn(e); } finally { if (botao) botao.disabled = false; }
};

// ---------- Lista por cliente (Caixa › A receber, e "Devendo" na aba Clientes, inclusive do funcionário) ----------
// Uma linha por cliente, do maior valor em aberto para o menor: em aberto, quantos pedidos, desde quando,
// último pagamento e o alerta. Clicar na linha abre a ficha do fiado (pedidos em aberto e pagamentos).

const confere = (nome, tel) => {
  const b = estado.busca.trim().toLowerCase();
  if (!b) return true;
  const dig = b.replace(/\D/g, "");
  return String(nome || "").toLowerCase().includes(b) || (dig.length >= 3 && String(tel || "").replace(/\D/g, "").includes(dig));
};

const etiquetas = (c) => [
  c.contaCorrente ? '<span class="tag tag-cc">sem prazo</span>' : "",
  c.atrasado > 0 ? `<span class="tag tag-menos">atrasado ${c.maiorAtraso} ${c.maiorAtraso === 1 ? "dia" : "dias"}</span>` : "",
  c.credito > 0 ? `<span class="tag tag-mais">crédito ${moeda(c.credito)}</span>` : "",
].join(" ");

/** HTML da lista. clientes: os do contasAReceber; opções: { quitados } */
function listaHtml(r, { quitados = false } = {}) {
  const lista = r.porCliente.filter((c) => (quitados || c.aberto > 0 || c.credito > 0) && confere(c.cliente, c.telefone))
    .sort((a, b) => b.aberto - a.aberto || a.cliente.localeCompare(b.cliente));
  return `<div class="table-container"><table class="tabela-fin tabela-receber" id="rc-tabela">
    <thead><tr><th>Cliente</th><th class="num">Em aberto</th><th class="num">Pedidos</th><th>Desde</th><th>Último pagamento</th><th>Alerta</th><th></th></tr></thead>
    <tbody>${lista.map((c) => {
      const tel = normalizarTelefone(c.telefone);
      return `<tr class="linha-clicavel ${c.atrasado > 0 ? "cor-vermelho" : c.alertas.length ? "cor-alerta" : ""}" data-chave="${esc(c.chave)}">
        <td><strong>${esc(c.cliente)}</strong> ${etiquetas(c)}<small>${esc(c.telefone || (c.clienteId ? "sem WhatsApp" : "sem cadastro"))}</small></td>
        <td class="num"><strong>${moeda(c.aberto)}</strong></td>
        <td class="num">${c.pedidosEmAberto || "—"}</td>
        <td>${c.emAbertoDesde ? `desde ${dataBR(c.emAbertoDesde).slice(0, 5)}<small>${c.diasEmAberto} dia(s)</small>` : "—"}</td>
        <td>${c.ultimoPagamento ? `${dataBR(c.ultimoPagamento)}<small>${moeda(c.ultimoPagamentoValor)}</small>` : "—"}</td>
        <td>${c.alertas.map((a) => `<span class="tag tag-alerta">⚠ ${esc(a.texto)}</span>`).join(" ") || (c.contaCorrente ? `<small class="texto-suave">${textoAlerta(c)}</small>` : "")}</td>
        <td class="orc-acoes">${c.aberto > 0 ? `<button class="btn-icon mini destaque-verde" data-rc="receber">Receber</button>` : ""}
          ${c.aberto > 0 && tel.ok ? `<button class="btn-icon mini" data-rc="cobrar">Cobrar 💬</button>` : ""}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="7" class="texto-suave">${estado.busca ? "Nenhum cliente com essa busca." : "Ninguém devendo. As vendas em Fiado aparecem aqui."}</td></tr>`}</tbody>
  </table></div>`;
}

// Alerta configurado (em branco = sem alerta)
const textoAlerta = (c) => [c.alertaLimite != null ? `limite ${moeda(c.alertaLimite)}` : "", c.alertaDias != null ? `${c.alertaDias} dias sem pagar` : ""].filter(Boolean).join(" · ") || "sem alerta";

// Venda com itens que dá para imprimir de novo (as 2 vias)
const vendaDa = (d) => (d.tipo === "fiado" ? C().itens.find((l) => String(l.id) === String(d.origemId) && l.conta === "venda_produtos") : null);

// ---------- Ficha do fiado do cliente ----------

const nomeDivida = (d) => d.tipo === "fiado_anterior" ? `Saldo anterior à virada (desde ${dataBR(d.data).slice(0, 5)})`
  : d.tipo === "cheque_devolvido" ? d.descricao : vendaDa(d)?.numero || d.descricao;
const situacaoDivida = (d) => d.estado === "pago" ? '<span class="tag tag-mais">pago</span>'
  : `${d.estado === "parcial" ? '<span class="tag">pago em parte</span>' : '<span class="tag tag-cc">em aberto</span>'}${d.situacao === "atrasado" ? ` <span class="tag tag-menos">atrasado ${d.diasAtraso} ${d.diasAtraso === 1 ? "dia" : "dias"}</span>` : d.vencimento && d.situacao === "a_vencer" ? ` <small class="texto-suave">vence ${dataBR(d.vencimento)}</small>` : ""}`;
// Cheque: em carteira · compensado · devolvido (pela data "bom para")
const situacaoCheque = (ch) => ch.devolvidoEm ? "devolvido" : ch.compensacao && ch.compensacao <= hoje() ? "compensado" : ch.depositadoEm ? "depositado" : "em carteira";

/** Pedidos em aberto (ou todos, com verPagos) e o histórico de pagamentos do cliente. */
function fichaFiadoHtml(c, { verPagos = false } = {}) {
  const porData = [...c.dividas].sort((a, b) => a.data.localeCompare(b.data) || String(a.origemId).localeCompare(String(b.origemId)));
  const visiveis = porData.filter((d) => verPagos || d.estado !== "pago");
  const nPagos = porData.filter((d) => d.estado === "pago").length;
  const nomePorOrigem = new Map(c.dividas.map((d) => [String(d.origemId) + "|" + d.tipo, d]));
  const quitouTxt = (r) => {
    const partes = r.quitou.map((q) => {
      const d = nomePorOrigem.get(String(q.origemId) + "|" + q.tipo);
      const nome = d ? (d.tipo === "fiado_anterior" ? "saldo anterior" : nomeDivida(d)) : "pedido";
      return d && q.valor < d.valor ? `parte da ${esc(nome)} (${moeda(q.valor)})` : `${esc(nome)} (${moeda(q.valor)})`;
    });
    const sobra = Math.round((r.valor + (r.desconto || 0) - r.quitou.reduce((s, q) => s + q.valor, 0)) * 100) / 100;
    if (sobra > 0) partes.push(`crédito ${moeda(sobra)}`);
    return partes.join(", ");
  };
  const formasTxt = (r) => {
    const chs = r.pagamentos.filter((p) => p.forma === "cheque");
    const outras = r.pagamentos.filter((p) => p.forma !== "cheque").map((p) => `${nomeForma(p.forma)} ${moeda(p.valor)}`);
    return [chs.length ? `${chs.length === 1 ? "1 cheque" : `${chs.length} cheques`} ${moeda(chs.reduce((s, p) => s + p.valor, 0))}` : "", ...outras].filter(Boolean).join(" + ");
  };
  const cheques = (r) => r.pagamentos.filter((p) => p.forma === "cheque").map((p) => {
    const ch = p.cheque || {};
    return `<li>Cheque ${ch.numero ? `nº ${esc(ch.numero)} ` : ""}${moeda(p.valor)} · bom para ${dataBR(ch.compensacao)}${ch.banco ? ` · ${esc(ch.banco)}` : ""}${ch.emissor ? ` · ${esc(ch.emissor)}` : ""} · <strong>${situacaoCheque(ch)}</strong></li>`;
  }).join("");
  return `<div class="rc-ficha-fiado" data-chave="${esc(c.chave)}">
    <div class="rc-ficha-barra"><button type="button" class="btn-icon mini" data-rc="extrato">🖨 Extrato</button>${normalizarTelefone(c.telefone).ok ? '<button type="button" class="btn-icon mini" data-rc="extrato-whats">💬 Enviar extrato</button>' : ""}</div>
    <div class="table-container"><table class="tabela-fin" id="rc-pedidos">
      <thead><tr><th>Pedido</th><th>Data</th><th class="num">Valor</th><th class="num">Pago</th><th class="num">Falta</th><th>Situação</th><th></th></tr></thead>
      <tbody>${visiveis.map((d) => `<tr class="${d.estado === "pago" ? "linha-paga" : ""}"><td><strong>${esc(nomeDivida(d))}</strong></td><td>${dataBR(d.data)}</td>
        <td class="num">${moeda(d.valor)}</td><td class="num">${d.pago ? moeda(d.pago) : "—"}</td><td class="num"><strong>${d.aberto ? moeda(d.aberto) : "—"}</strong></td>
        <td>${situacaoDivida(d)}</td>
        <td>${vendaDa(d) ? `<button class="btn-icon mini" data-rc-via="${esc(d.origemId)}" title="Imprimir as vias deste pedido">🖨 Vias</button> <button class="btn-icon mini so-dono" data-rc-corrigir="${esc(d.origemId)}" title="Abrir a venda de volta para corrigir (mantém o número)">Corrigir</button>` : ""}</td></tr>`).join("")
        || `<tr><td colspan="7" class="texto-suave">${c.dividas.length ? "Nenhum pedido em aberto." : "Sem compras no fiado."}</td></tr>`}</tbody>
    </table></div>
    ${nPagos ? `<button type="button" class="link-suave" data-rc="pagos">${verPagos ? "Esconder pedidos pagos" : `Ver pedidos pagos (${nPagos})`}</button>` : ""}
    <h4>Pagamentos</h4>
    <div class="table-container"><table class="tabela-fin" id="rc-pagamentos-hist">
      <thead><tr><th>Data</th><th class="num">Valor</th><th>Forma</th><th>Recebeu</th><th>Quitou</th><th></th></tr></thead>
      <tbody>${[...c.recebimentos].reverse().map((r) => `<tr><td>${dataBR(r.data)}</td><td class="num"><strong>${moeda(r.valor)}</strong>${r.desconto ? `<small>+ desconto ${moeda(r.desconto)}</small>` : ""}</td>
        <td>${esc(formasTxt(r))}${cheques(r) ? `<ul class="rc-cheques">${cheques(r)}</ul>` : ""}${r.descricao && !/^Recebimento de /.test(r.descricao) ? `<small>${esc(r.descricao)}</small>` : ""}</td>
        <td>${esc(r.recebidoPor || "—")}</td><td><small>${quitouTxt(r) || "—"}</small></td>
        <td><button class="btn-icon mini" data-rc-recibo="${esc(r.id)}" title="Imprimir ou enviar o recibo deste pagamento">🧾 Recibo</button> <button class="delete-btn so-dono" data-rc-estornar="${esc(r.id)}" title="Desfazer este recebimento (a dívida volta)">Estornar</button></td></tr>`).join("")
        || '<tr><td colspan="6" class="texto-suave">Nenhum pagamento ainda.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// Cabeçalho da ficha no Caixa › A receber (na aba Clientes, o cabeçalho é o da própria ficha do cliente)
function fichaCaixaHtml(c) {
  const tel = normalizarTelefone(c.telefone);
  return `<section class="glass-panel ficha-fiado">
    <div class="painel-titulo">
      <div><h2>${esc(c.cliente)} ${etiquetas(c)}</h2>
        <small class="texto-suave">em aberto <strong>${moeda(c.aberto)}</strong> · ${c.pedidosEmAberto} ${c.pedidosEmAberto === 1 ? "pedido" : "pedidos"}${c.emAbertoDesde ? ` · desde ${dataBR(c.emAbertoDesde)}` : ""}${c.contaCorrente ? ` · alerta: ${esc(textoAlerta(c))}` : ""}</small>
        ${c.alertas.length ? `<div>${c.alertas.map((a) => `<span class="tag tag-alerta">⚠ ${esc(a.texto)}</span>`).join(" ")}</div>` : ""}</div>
      <button type="button" class="btn-icon" data-rc="voltar">← A receber</button>
    </div>
    <div class="ficha-acoes">
      ${c.aberto > 0 ? '<button type="button" class="btn-icon destaque-verde" data-rc="receber">Receber</button>' : ""}
      ${c.aberto > 0 && tel.ok ? '<button type="button" class="btn-icon" data-rc="cobrar">Cobrar no WhatsApp 💬</button>' : ""}
      ${c.clienteId ? `<button type="button" class="link-suave" data-rc-ficha="${esc(c.clienteId)}">Abrir cadastro do cliente ›</button>` : '<span class="texto-suave">Cliente sem cadastro: cadastre em Clientes e Orçamentos › Clientes para definir o prazo e os alertas.</span>'}
    </div>
    ${fichaFiadoHtml(c, { verPagos: estado.verPagos })}
  </section>`;
}

// ---------- Caixa › A receber ----------

function calcular() {
  const r = contasAReceber(C().itens, C().configFinanceiro, hoje(), window.Clientes?.lista || []);
  const ch = cheques(C().itens, C().configFinanceiro, hoje()).recebidos.filter((c) => c.situacao === "a_compensar");
  const carteira = ch.reduce((s, c) => s + centavos(c.valor), 0) / 100;
  return { r, carteira, chequesCarteira: ch, naRua: Math.round((r.totalAberto + carteira) * 100) / 100 };
}

function render(el) {
  estado.el = el;
  if (!C()) return;
  if (!window.Clientes?.lista?.length && !estado.pediuClientes) {
    estado.pediuClientes = true;
    window.Clientes?.carregar().then(() => render(el));
  }
  const { r, carteira, naRua } = calcular();
  const ficha = estado.ficha ? r.porCliente.find((c) => c.chave === estado.ficha) : null;
  if (ficha) { el.innerHTML = `<div class="rc-comp" data-ctx="caixa">${fichaCaixaHtml(ficha)}</div>`; return; }
  estado.ficha = null;
  const atrasados = r.porCliente.filter((c) => c.atrasado > 0).length;
  el.innerHTML = `
  <div class="saldos-grid receber-cards">
    <div class="total-bloco"><span>A receber</span><strong>${moeda(r.totalAberto)}</strong><small class="texto-suave">${r.porCliente.filter((c) => c.aberto > 0).length} cliente(s)</small>${r.totalContaCorrente ? `<small class="texto-suave">sem prazo ${moeda(r.totalContaCorrente)}</small>` : ""}</div>
    <div class="total-bloco"><span>Atrasado</span><strong class="${r.totalAtrasado ? "type-expense" : ""}">${moeda(r.totalAtrasado)}</strong><small class="texto-suave">${atrasados} cliente(s) com atraso</small></div>
    <div class="total-bloco"><span>Cheques em carteira</span><strong>${moeda(carteira)}</strong><small class="texto-suave">a compensar</small></div>
    <div class="total-bloco destaque"><span>Total na rua</span><strong>${moeda(naRua)}</strong><small class="texto-suave">fiado + cheques em carteira</small></div>
  </div>
  <section class="glass-panel rc-comp" data-ctx="caixa">
    <div class="painel-titulo receber-topo">
      <h2>A receber por cliente</h2>
      <input type="search" id="rc-busca" class="orc-busca" placeholder="🔎 nome ou telefone" value="${esc(estado.busca)}" aria-label="Buscar cliente">
    </div>
    <label class="check texto-suave"><input type="checkbox" id="rc-quitados" ${estado.quitados ? "checked" : ""}> Mostrar também quem já pagou tudo</label>
    <div id="rc-conteudo">${listaHtml(r, { quitados: estado.quitados })}</div>
    <p class="texto-suave">Clique no cliente para ver os pedidos em aberto e os pagamentos.</p>
  </section>`;
  el.querySelector("#rc-busca").addEventListener("input", (e) => { estado.busca = e.target.value; $("rc-conteudo").innerHTML = listaHtml(calcular().r, { quitados: estado.quitados }); });
  $("rc-quitados").addEventListener("change", (e) => { estado.quitados = e.target.checked; $("rc-conteudo").innerHTML = listaHtml(calcular().r, { quitados: estado.quitados }); });
}

// Aba Clientes › Devendo (dono e funcionário): a mesma lista; clicar abre a ficha do cliente
function devendoHtml(busca) {
  estado.busca = busca || "";
  const r = contasAReceber(C()?.itens || [], C()?.configFinanceiro, hoje(), window.Clientes?.lista || []);
  return `<div class="rc-comp" data-ctx="clientes"><p class="texto-suave">A receber: <strong>${moeda(r.totalAberto)}</strong> · ${r.porCliente.filter((c) => c.aberto > 0).length} cliente(s)</p>${listaHtml(r)}</div>`;
}
// Ficha do cliente (aba Clientes): os pedidos em aberto e os pagamentos do fiado dele
function fichaDoCliente(clienteId, { verPagos = false } = {}) {
  const r = contasAReceber(C()?.itens || [], C()?.configFinanceiro, hoje(), window.Clientes?.lista || []);
  const c = r.porCliente.find((x) => String(x.clienteId) === String(clienteId));
  return c ? { c, html: `<div class="rc-comp" data-ctx="clientes">${fichaFiadoHtml(c, { verPagos })}</div>` } : null;
}

// Os mesmos nomes de forma do resto do sistema
const NOMES_FORMA = Object.fromEntries(FORMAS_PADRAO.map((f) => [f.id, f.nome.replace(/\s*\(.*\)$/, "")]));
const nomeForma = (f) => NOMES_FORMA[f] || f;

// ---------- Receber ----------

// O saldo do cliente é lido do servidor na hora de receber (outro aparelho pode ter recebido ou vendido fiado)
const ultimoRecebimentoDe = (clienteId) => (C().itens || []).filter((l) => l.conta === "recebimento" && String(l.clienteId || "") === String(clienteId || ""))
  .reduce((m, l) => (String(l.criadoEm || "") > m ? String(l.criadoEm) : m), "");
function situacaoAtual(c) {
  const r = contasAReceber(C().itens, C().configFinanceiro, hoje(), window.Clientes?.lista || []);
  return r.porCliente.find((x) => (c.clienteId ? String(x.clienteId) === String(c.clienteId) : x.cliente === c.cliente)) || { ...c, aberto: 0, atrasado: 0, dividas: [] };
}
async function abrirReceber(c0) {
  if (C().somenteLeitura) return alert("Sem conexão com a nuvem. Nada pode ser lançado.");
  try { await C().recarregar(); } catch { /* sem conexão: o aviso aparece ao gravar */ }
  if (C().somenteLeitura) return alert("Sem conexão com a nuvem. Nada pode ser lançado.");
  const c = situacaoAtual(c0);
  estado.ultimoVisto = ultimoRecebimentoDe(c.clienteId);
  estado.atual = c;
  estado.idReceb = null; // recebimento novo; numa nova tentativa (falha de internet) o mesmo identificador
  const abertas = c.dividas.filter((d) => d.aberto > 0);
  $("rc-receber-titulo").textContent = `Receber de ${c.cliente}`;
  $("rc-receber-info").innerHTML = `Em aberto: <strong>${moeda(c.aberto)}</strong>${c.atrasado ? ` · atrasado ${moeda(c.atrasado)}` : ""}${c.contaCorrente && c.aberto ? ` · sem prazo, em aberto há ${c.diasEmAberto} dia(s)` : ""}`;
  $("rc-valor").value = c.aberto.toFixed(2);
  $("rc-data").value = hoje();
  $("rc-desc").value = "";
  if ($("rc-desconto")) $("rc-desconto").value = "";
  // Marcar pedidos: os em aberto, do mais antigo para o mais novo
  estado.marcados = new Set();
  document.querySelector('input[name="rc-modo"][value="livre"]').checked = true;
  $("rc-marcar").hidden = true;
  $("rc-marcar").innerHTML = `<div class="rc-marcar-topo"><button type="button" class="link-suave" id="rc-marcar-todos">Marcar todos</button></div>
    <div class="table-container"><table class="tabela-fin"><tbody>${[...abertas].sort((a, b) => a.data.localeCompare(b.data) || String(a.origemId).localeCompare(String(b.origemId))).map((d) =>
      `<tr><td><label class="check"><input type="checkbox" class="rc-marca" value="${esc(d.origemId)}"> <strong>${esc(nomeDivida(d))}</strong></label></td><td>${dataBR(d.data)}</td>
        <td class="num">falta <strong>${moeda(d.aberto)}</strong>${d.estado === "parcial" ? ' <small class="texto-suave">(pago em parte)</small>' : ""}</td></tr>`).join("")}</tbody></table></div>`;
  estado.editor = criarEditorPagamentos($("rc-pagamentos"), { total: c.aberto, semFiado: true, emitente: () => c.cliente });
  $("modal-receber").style.display = "flex";
  atualizarPrevia();
  $("rc-valor").focus();
}

// Desconto no acerto: só o dono (o campo nem aparece para o funcionário; o servidor também recusa)
const descontoDigitado = () => (window.MODO_FUNC ? 0 : Math.max(0, Math.round((num($("rc-desconto")?.value) || 0) * 100) / 100));
const modoReceber = () => document.querySelector('input[name="rc-modo"]:checked')?.value || "livre";

// Marcar pedidos: o valor a receber é a soma do que falta nos marcados
function aoMarcar() {
  const c = estado.atual;
  estado.marcados = new Set([...document.querySelectorAll(".rc-marca:checked")].map((i) => i.value));
  const total = c.dividas.filter((d) => estado.marcados.has(String(d.origemId))).reduce((s, d) => s + centavos(d.aberto), 0) / 100;
  $("rc-valor").value = total ? total.toFixed(2) : "";
  estado.editor?.definirTotal(total);
  atualizarPrevia();
}

// O que fica pago com este recebimento: simula com o mesmo cálculo da ficha (do mais antigo para o mais novo;
// marcados primeiro)
function simular(valor, desconto = descontoDigitado()) {
  const c = estado.atual;
  const vendaIds = modoReceber() === "marcar" ? [...estado.marcados] : [];
  const previa = { id: "__previa", v: 2, conta: "recebimento", value: valor, competencia: $("rc-data").value || hoje(), date: $("rc-data").value || hoje(),
    clienteId: c.clienteId, cliente: c.cliente, pagamentos: [{ forma: "dinheiro", valor }], ...(vendaIds.length ? { vendaIds } : {}), ...(desconto ? { desconto } : {}) };
  const r = contasAReceber([...C().itens, previa], C().configFinanceiro, hoje(), window.Clientes?.lista || []);
  return r.porCliente.find((x) => x.chave === c.chave) || null;
}
function atualizarPrevia() {
  const c = estado.atual;
  const el = $("rc-previa");
  if (!c || !el) return;
  const valor = num($("rc-valor").value);
  $("rc-valor-nota").textContent = modoReceber() === "marcar" ? "Quita os pedidos marcados (do mais antigo para o mais novo); valor menor deixa o último pago em parte." : "Quita do pedido mais antigo para o mais novo; o último pode ficar pago em parte.";
  if (!(valor > 0)) { el.hidden = true; return; }
  const depois = simular(valor);
  if (!depois) { el.hidden = true; return; }
  const antes = new Map(c.dividas.map((d) => [d.tipo + "|" + d.origemId, d]));
  const pagos = [], parte = [];
  for (const d of depois.dividas) {
    const a = antes.get(d.tipo + "|" + d.origemId);
    if (!a || a.aberto <= 0) continue;
    if (d.aberto <= 0) pagos.push(nomeDivida(d));
    else if (d.aberto < a.aberto) parte.push(`${nomeDivida(d)} (falta ${moeda(d.aberto)})`);
  }
  const desc = descontoDigitado();
  const sobra = Math.round((valor + desc - c.aberto) * 100) / 100;
  el.hidden = false;
  el.className = `aviso rc-previa ${sobra > 0 ? "aviso-alerta" : ""}`;
  el.innerHTML = [pagos.length ? `Ficam pagos: <strong>${esc(pagos.join(", "))}</strong>` : "",
    parte.length ? `Pago em parte: ${esc(parte.join(", "))}` : "",
    desc ? `Desconto no acerto: ${moeda(desc)}` : "",
    `Continua em aberto: <strong>${moeda(Math.max(0, depois.aberto))}</strong>`,
    sobra > 0 ? `Sobram <strong>${moeda(sobra)}</strong> (vira crédito do cliente, se você confirmar)` : ""].filter(Boolean).join(" · ");
}

function fecharReceber() { $("modal-receber").style.display = "none"; }

async function salvarRecebimento(e) {
  e.preventDefault();
  const c = estado.atual;
  const valor = num($("rc-valor").value);
  if (!(valor > 0)) return alert("Informe o valor recebido.");
  let pagamentos;
  try { pagamentos = estado.editor.ler(); } catch (err) { return alert(err.message); }
  if (!C().podeGravar()) return;
  const desconto = descontoDigitado();
  // Mais do que deve (comum com cheques: dívida de 3.980 paga com 4 cheques de 1.000): pergunta antes
  if (valor + desconto > c.aberto + 0.005) {
    if (desconto && valor <= c.aberto + 0.005) return alert(`O desconto passa do que falta: o cliente deve ${moeda(c.aberto)} e pagou ${moeda(valor)}. Desconto máximo: ${moeda(Math.max(0, Math.round((c.aberto - valor) * 100) / 100))}.`);
    if (desconto) return alert("Com sobra (crédito), não dá desconto. Tire o desconto ou corrija o valor.");
    if (!confirm(`Sobram ${moeda(Math.round((valor - c.aberto) * 100) / 100)} (o cliente deve ${moeda(c.aberto)}).\n\nGuardar como crédito do cliente?\n(Ele abate a próxima compra.)`)) { $("rc-valor").focus(); return; }
  }
  const previaFinal = simular(valor);
  const item = {
    id: (estado.idReceb ||= C().novoId("R")), v: 2, conta: "recebimento", value: Math.round(valor * 100) / 100, competencia: $("rc-data").value || hoje(),
    clienteId: c.clienteId, cliente: c.cliente, pagamentos, description: $("rc-desc").value.trim() || `Recebimento de ${c.cliente}`,
  };
  if (modoReceber() === "marcar" && estado.marcados.size) item.vendaIds = [...estado.marcados];
  if (desconto) item.desconto = desconto;
  item.ultimoRecebimentoVisto = estado.ultimoVisto || "";
  let gravou = false;
  for (let tentativa = 0; tentativa < 3 && !gravou; tentativa++) {
    try {
      await window.api("/api/lancamento", { method: "POST", body: { itens: [item] } });
      gravou = true;
    } catch (err) {
      // Outro aparelho recebeu deste cliente depois que esta tela leu o saldo: mostra o saldo novo e pergunta
      if (err.dados?.recebidoRecente) {
        await C().recarregar();
        const agora = situacaoAtual(c);
        if (!confirm(`${err.message}\n\nEm aberto agora: ${moeda(err.dados.aberto ?? agora.aberto)}.\nReceber mais ${moeda(valor)} de ${c.cliente}?`)) {
          fecharReceber();
          window.ClientesUI?.atualizar?.();
          return;
        }
        item.ultimoRecebimentoVisto = estado.ultimoVisto = err.dados.ultimoRecebimento || ultimoRecebimentoDe(c.clienteId);
        item.confirmarOutro = true;
        c.aberto = err.dados.aberto ?? agora.aberto;
        continue;
      }
      alert(`Não foi salvo: ${err.message}`);
      return;
    }
  }
  if (gravou) {
    await C().recarregar();
    estado.idReceb = null;
    fecharReceber();
    const resta = Math.max(0, Math.round((c.aberto - valor - desconto) * 100) / 100);
    const sobra = Math.max(0, Math.round((valor - c.aberto) * 100) / 100);
    const pagosAgora = previaFinal ? previaFinal.dividas.filter((d) => d.aberto <= 0 && c.dividas.some((a) => a.tipo === d.tipo && a.origemId === d.origemId && a.aberto > 0)).map(nomeDivida) : [];
    const msg = `Recebido ${moeda(valor)} de ${c.cliente}.${desconto ? `\nDesconto no acerto: ${moeda(desconto)}.` : ""}${pagosAgora.length ? `\nFicaram pagos: ${pagosAgora.join(", ")}.` : ""}${resta ? `\nAinda em aberto: ${moeda(resta)}.` : "\nQuitado!"}${sobra ? `\nCrédito do cliente: ${moeda(sobra)}.` : ""}${pagamentos.some((p) => p.forma === "cheque") ? `\n${pagamentos.filter((p) => p.forma === "cheque").length > 1 ? "Os cheques foram" : "O cheque foi"} para a carteira (Caixa › Cheques).` : ""}`;
    abrirRecibo(c.chave, item.id, msg);
  }
}

function cobrar(c) {
  const texto = textoCobrancaFiado(c, hoje());
  try {
    window.open(linkWhatsApp(c.telefone, texto), "_blank", "noopener");
  } catch (err) {
    alert(err.message);
  }
}

// ---------- Relatórios › A receber ----------

function relatorio(el) {
  if (!C()) return;
  const { r, carteira, chequesCarteira, naRua } = calcular();
  const em30 = somarDias(hoje(), 30);
  const ch30 = chequesCarteira.filter((c) => c.compensacao <= em30);
  const lista = r.porCliente.filter((c) => c.aberto > 0 && !c.contaCorrente);
  const cc = r.porCliente.filter((c) => c.aberto > 0 && c.contaCorrente);
  el.innerHTML = `
  <section class="glass-panel">
    <div class="painel-titulo"><h2>Sem prazo</h2><span class="texto-suave">posição de ${dataBR(hoje())} · acerta quando juntar</span></div>
    <div class="table-container"><table class="tabela-fin">
      <thead><tr><th>Cliente</th><th>WhatsApp</th><th class="num">Em aberto</th><th>Em aberto há</th><th>Último pagamento</th><th>Alerta</th></tr></thead>
      <tbody>${cc.map((c) => `<tr><td>${esc(c.cliente)}</td><td>${esc(c.telefone || "—")}</td><td class="num">${moeda(c.aberto)}</td>
        <td>${c.diasEmAberto} dia(s) (desde ${dataBR(c.emAbertoDesde)})</td><td>${c.ultimoPagamento ? dataBR(c.ultimoPagamento) : "—"}</td>
        <td>${c.alertas.map((a) => `⚠ ${esc(a.texto)}`).join("; ") || "—"}</td></tr>`).join("")
        || '<tr><td colspan="6" class="texto-suave">Nenhum cliente sem prazo em aberto.</td></tr>'}</tbody>
      <tfoot><tr class="dre-total"><td colspan="2">Total sem prazo</td><td class="num">${moeda(r.totalContaCorrente)}</td><td colspan="3"></td></tr></tfoot>
    </table></div>
  </section>
  <section class="glass-panel">
    <div class="painel-titulo"><h2>Fiado com prazo</h2><span class="texto-suave">posição de ${dataBR(hoje())}</span></div>
    <div class="table-container"><table class="tabela-fin">
      <thead><tr><th>Cliente</th><th>WhatsApp</th><th class="num">Em aberto</th><th class="num">Atrasado</th><th class="num">Maior atraso</th><th>Próximo vencimento</th></tr></thead>
      <tbody>${lista.map((c) => `<tr><td>${esc(c.cliente)}</td><td>${esc(c.telefone || "—")}</td><td class="num">${moeda(c.aberto)}</td>
        <td class="num">${c.atrasado ? moeda(c.atrasado) : "—"}</td><td class="num">${c.maiorAtraso ? `${c.maiorAtraso} dia(s)` : "—"}</td><td>${c.proximoVencimento ? dataBR(c.proximoVencimento) : "—"}</td></tr>`).join("")
        || '<tr><td colspan="6" class="texto-suave">Nada a receber.</td></tr>'}</tbody>
      <tfoot><tr class="dre-total"><td colspan="2">Total com prazo</td><td class="num">${moeda(r.totalComVencimento)}</td><td class="num">${moeda(r.totalAtrasado)}</td><td colspan="2"></td></tr></tfoot>
    </table></div>
  </section>
  <section class="glass-panel">
    <div class="painel-titulo"><h2>Cheques a compensar nos próximos 30 dias</h2></div>
    <div class="table-container"><table class="tabela-fin">
      <thead><tr><th>Compensa em</th><th>Nº</th><th>Emissor / cliente</th><th class="num">Valor</th></tr></thead>
      <tbody>${ch30.map((c) => `<tr><td>${dataBR(c.compensacao)}</td><td>${esc(c.numero || "—")}</td><td>${esc(c.emissor || c.cliente || "—")}</td><td class="num">${moeda(c.valor)}</td></tr>`).join("")
        || '<tr><td colspan="4" class="texto-suave">Nenhum cheque a compensar nos próximos 30 dias.</td></tr>'}</tbody>
    </table></div>
  </section>
  <div class="saldos-grid">
    <div class="total-bloco"><span>Fiado em aberto</span><strong>${moeda(r.totalAberto)}</strong></div>
    <div class="total-bloco"><span>Cheques em carteira</span><strong>${moeda(carteira)}</strong></div>
    <div class="total-bloco destaque"><span>Total na rua</span><strong>${moeda(naRua)}</strong></div>
  </div>`;
}

// ---------- Recibo e extrato ----------

const lojaAtual = () => lojaDaConfig(C()?.configFinanceiro || {});
const clientesLista = () => window.Clientes?.lista || [];
const clienteDaChave = (chave, itens = C().itens) => contasAReceber(itens, C().configFinanceiro, hoje(), clientesLista()).porCliente.find((x) => x.chave === chave) || null;

// Dados do recibo de um pagamento: o que ele quitou e a posição do cliente logo depois dele
function dadosDoRecibo(chave, recebimentoId) {
  const c = clienteDaChave(chave);
  const r = c?.recebimentos.find((x) => x.id === recebimentoId);
  if (!r) return null;
  const porOrigem = new Map(c.dividas.map((d) => [d.tipo + "|" + d.origemId, d]));
  const quitou = r.quitou.map((q) => {
    const d = porOrigem.get(q.tipo + "|" + q.origemId);
    return { nome: d ? (d.tipo === "fiado_anterior" ? "saldo anterior à virada" : nomeDivida(d)) : "pedido", valor: q.valor, parte: Boolean(d && q.valor < d.valor) };
  });
  // tudo o que já existia quando este pagamento foi lançado (pela data e pela hora do lançamento)
  const ate = C().itens.filter((l) => (l.competencia || "") <= r.data && (!l.criadoEm || !r.criadoEm || String(l.criadoEm) <= String(r.criadoEm)));
  const depois = clienteDaChave(chave, [...ate]) || c;
  return { c, dados: { loja: lojaAtual(), cliente: c.cliente, r: { ...r, quitou }, restante: depois.aberto, credito: depois.credito } };
}

function imprimirFolha(html) {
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
function enviarWhats(telefone, texto) {
  const t = normalizarTelefone(telefone);
  if (!t.ok) return alert("Cliente sem WhatsApp no cadastro: cadastre o número em Clientes para enviar.");
  window.open(linkWhatsApp(telefone, texto), "_blank", "noopener");
}

// Janela do recibo: depois de receber (com a mensagem do que ficou pago) ou pela ficha (🧾 Recibo)
function abrirRecibo(chave, recebimentoId, mensagem = "") {
  const d = dadosDoRecibo(chave, recebimentoId);
  if (!d) { if (mensagem) alert(mensagem); return; }
  estado.recibo = d;
  $("rb-titulo").textContent = mensagem ? "Recebido" : `Recibo de ${d.c.cliente}`;
  $("rb-msg").innerHTML = mensagem ? esc(mensagem).replace(/\n/g, "<br>") : `${dataBR(d.dados.r.data)} · ${moeda(d.dados.r.valor)}`;
  $("rb-whats").hidden = !normalizarTelefone(d.c.telefone).ok;
  $("modal-recibo").style.display = "flex";
}
$("rb-fechar").addEventListener("click", () => { $("modal-recibo").style.display = "none"; });
$("rb-imprimir").addEventListener("click", () => estado.recibo && imprimirFolha(reciboHtml(estado.recibo.dados)));
$("rb-whats").addEventListener("click", () => estado.recibo && enviarWhats(estado.recibo.c.telefone, reciboTexto(estado.recibo.dados)));

function extrato(c, { whats = false } = {}) {
  const dados = { loja: lojaAtual(), c, hoje: hoje(), nomeDivida };
  if (whats) return enviarWhats(c.telefone, extratoTexto(dados));
  imprimirFolha(extratoHtml(dados));
}

// ---------- Eventos ----------

document.addEventListener("click", (e) => {
  const comp = e.target.closest(".rc-comp");
  if (!comp) return;
  const ctx = comp.dataset.ctx;
  const b = e.target.closest("[data-rc], [data-rc-estornar], [data-rc-ficha], [data-rc-via], [data-rc-corrigir], [data-rc-recibo]");
  if (b?.dataset.rcRecibo) return abrirRecibo(e.target.closest("[data-chave]")?.dataset.chave, b.dataset.rcRecibo);
  if (b?.dataset.rcFicha) return window.ClientesUI?.abrirFicha(b.dataset.rcFicha);
  if (b?.dataset.rcCorrigir) return window.Vendas?.corrigir(b.dataset.rcCorrigir);
  if (b?.dataset.rcVia) return window.Vendas?.vias(b.dataset.rcVia);
  if (b?.dataset.rcEstornar) {
    if (confirm("Estornar este recebimento? O valor volta a ficar em aberto para o cliente.")) C().excluir(b.dataset.rcEstornar, { confirmado: true });
    return;
  }
  if (b?.dataset.rc === "voltar") { estado.ficha = null; estado.verPagos = false; return render(estado.el); }
  if (b?.dataset.rc === "pagos") {
    if (ctx === "clientes") return window.ClientesUI?.alternarPagos?.();
    estado.verPagos = !estado.verPagos;
    return render(estado.el);
  }
  const chave = e.target.closest("[data-chave]")?.dataset.chave;
  const c = chave && calcular().r.porCliente.find((x) => x.chave === chave);
  if (!c) return;
  if (b?.dataset.rc === "receber") return abrirReceber(c);
  if (b?.dataset.rc === "cobrar") return cobrar(c);
  if (b?.dataset.rc === "extrato") return extrato(c);
  if (b?.dataset.rc === "extrato-whats") return extrato(c, { whats: true });
  // clique na linha da lista: abre a ficha do fiado
  if (!b && e.target.closest("#rc-tabela tr[data-chave]")) {
    if (ctx === "clientes") {
      if (c.clienteId) return window.ClientesUI?.abrirFicha(c.clienteId);
      return alert("Cliente sem cadastro: cadastre em Clientes para ver a ficha.");
    }
    estado.ficha = c.chave;
    estado.verPagos = false;
    render(estado.el);
    estado.el?.scrollIntoView({ block: "start" });
  }
});
$("rc-receber-form").addEventListener("submit", travar(salvarRecebimento));
$("rc-receber-cancelar").addEventListener("click", fecharReceber);
$("rc-valor").addEventListener("input", (e) => { estado.editor?.definirTotal(num(e.target.value) || 0); atualizarPrevia(); });
$("rc-data").addEventListener("change", atualizarPrevia);
$("rc-desconto")?.addEventListener("input", atualizarPrevia);
$("rc-modo").addEventListener("change", () => {
  const marcar = modoReceber() === "marcar";
  $("rc-marcar").hidden = !marcar;
  if (marcar) aoMarcar();
  else { $("rc-valor").value = estado.atual.aberto.toFixed(2); estado.editor?.definirTotal(estado.atual.aberto); atualizarPrevia(); }
});
$("rc-marcar").addEventListener("change", (e) => { if (e.target.classList.contains("rc-marca")) aoMarcar(); });
$("rc-marcar").addEventListener("click", (e) => {
  if (e.target.id !== "rc-marcar-todos") return;
  const caixas = [...document.querySelectorAll(".rc-marca")];
  const todos = caixas.every((i) => i.checked);
  caixas.forEach((i) => { i.checked = !todos; });
  e.target.textContent = todos ? "Marcar todos" : "Desmarcar todos";
  aoMarcar();
});

window.ReceberUI = { voltarLista() { estado.ficha = null; estado.verPagos = false; }, render, relatorio, abertasDoCliente, abrirReceber, cobrar, devendoHtml, fichaDoCliente, listaHtml };
