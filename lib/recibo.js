// Recibo de pagamento do fiado e extrato do cliente: HTML para imprimir (A4, com o cabeçalho da loja) e texto para
// o WhatsApp. Funções puras: recebem os dados já calculados (contasAReceber) e a loja (lojaDaConfig).
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const moedaRecibo = (v) => "R$ " + (Number(v) || 0).toFixed(2).replace("-", "−").replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
const NOMES = { dinheiro: "Dinheiro", pix_bradesco: "PIX", pix_picpay: "PIX", transferencia: "Transferência", debito: "Cartão de débito",
  credito: "Cartão de crédito", credito_parcelado: "Crédito parcelado", cheque: "Cheque" };
const nomeForma = (f) => NOMES[f] || f;

const ESTILO = `<style>
.rb-folha { font-family: Arial, Helvetica, sans-serif; color: #111; padding: 12mm 14mm; font-size: 10.5pt; }
.rb-topo { display: flex; justify-content: space-between; gap: 8mm; border-bottom: 1.5px solid #111; padding-bottom: 3mm; margin-bottom: 4mm; }
.rb-topo strong { font-size: 13pt; } .rb-topo span { display: block; font-size: 9pt; }
.rb-titulo { font-size: 14pt; font-weight: 700; margin: 0 0 3mm; }
.rb-folha table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; }
.rb-folha th, .rb-folha td { border-bottom: 1px solid #bbb; padding: 1.2mm 1.5mm; text-align: left; vertical-align: top; }
.rb-folha .num { text-align: right; white-space: nowrap; }
.rb-total { font-size: 12pt; font-weight: 700; }
.rb-assina { margin-top: 14mm; display: flex; justify-content: space-between; gap: 10mm; }
.rb-assina div { flex: 1; border-top: 1px solid #111; text-align: center; padding-top: 1mm; font-size: 9pt; }
.rb-nota { font-size: 9pt; color: #444; }
</style>`;

function topo(loja) {
  return `<div class="rb-topo"><div><strong>${esc(loja.nome || "")}</strong>${loja.endereco ? `<span>${esc(loja.endereco)}</span>` : ""}${loja.cidade ? `<span>${esc(loja.cidade)}</span>` : ""}</div>
    <div>${loja.telefone ? `<span>${esc(loja.telefone)}</span>` : ""}${loja.whatsapp ? `<span>WhatsApp ${esc(loja.whatsapp)}</span>` : ""}</div></div>`;
}

const linhaCheque = (p) => `Cheque${p.cheque?.numero ? ` nº ${p.cheque.numero}` : ""}${p.cheque?.banco ? ` (${p.cheque.banco})` : ""} · ${moedaRecibo(p.valor)} · bom para ${dataBR(p.cheque?.compensacao)}${p.cheque?.emissor ? ` · ${p.cheque.emissor}` : ""}`;

/**
 * r: { data, valor, desconto, pagamentos[{forma, valor, cheque}], quitou[{nome, valor, parte}], recebidoPor }
 * cliente: nome; restante: o que continua em aberto depois; credito: crédito do cliente depois
 */
export function reciboHtml({ loja = {}, cliente, r, restante = 0, credito = 0 }) {
  const outras = r.pagamentos.filter((p) => p.forma !== "cheque");
  const cheques = r.pagamentos.filter((p) => p.forma === "cheque");
  return `${ESTILO}<div class="rb-folha">${topo(loja)}
    <p class="rb-titulo">RECIBO</p>
    <p>Recebemos de <strong>${esc(cliente)}</strong> a quantia de <strong>${moedaRecibo(r.valor)}</strong> em ${dataBR(r.data)}, referente a pagamento de compras a prazo.</p>
    <table><thead><tr><th>Forma</th><th class="num">Valor</th></tr></thead><tbody>
      ${outras.map((p) => `<tr><td>${esc(nomeForma(p.forma))}</td><td class="num">${moedaRecibo(p.valor)}</td></tr>`).join("")}
      ${cheques.map((p) => `<tr><td>${esc(linhaCheque(p))}</td><td class="num">${moedaRecibo(p.valor)}</td></tr>`).join("")}
      ${r.desconto ? `<tr><td>Desconto no acerto</td><td class="num">${moedaRecibo(r.desconto)}</td></tr>` : ""}
    </tbody></table>
    ${r.quitou?.length ? `<p><strong>Pedidos pagos com este valor:</strong></p><table><tbody>${r.quitou.map((q) => `<tr><td>${esc(q.parte ? `parte do ${q.nome}` : q.nome)}</td><td class="num">${moedaRecibo(q.valor)}</td></tr>`).join("")}</tbody></table>` : ""}
    <p class="rb-total">${restante > 0 ? `Saldo restante em aberto: ${moedaRecibo(restante)}` : "Nada mais em aberto."}${credito > 0 ? ` · Crédito do cliente: ${moedaRecibo(credito)}` : ""}</p>
    ${cheques.length ? '<p class="rb-nota">Pagamento em cheque: quitado na compensação de cada cheque. Cheque devolvido volta a ser dívida.</p>' : ""}
    <div class="rb-assina"><div>${esc(loja.nome || "Loja")}${r.recebidoPor ? ` · recebido por ${esc(r.recebidoPor)}` : ""}</div><div>${esc(cliente)}</div></div>
  </div>`;
}

export function reciboTexto({ loja = {}, cliente, r, restante = 0, credito = 0 }) {
  const l = [`*Recibo${loja.nome ? ` · ${loja.nome}` : ""}*`, `${dataBR(r.data)} · ${cliente}`, "", `Recebemos *${moedaRecibo(r.valor)}*:`];
  for (const p of r.pagamentos) l.push(p.forma === "cheque" ? `• ${linhaCheque(p)}` : `• ${nomeForma(p.forma)}: ${moedaRecibo(p.valor)}`);
  if (r.desconto) l.push(`• Desconto no acerto: ${moedaRecibo(r.desconto)}`);
  if (r.quitou?.length) l.push("", "Pedidos pagos:", ...r.quitou.map((q) => `• ${q.parte ? `parte do ${q.nome}` : q.nome}: ${moedaRecibo(q.valor)}`));
  l.push("", restante > 0 ? `Saldo restante: *${moedaRecibo(restante)}*` : "Nada mais em aberto. Obrigado!");
  if (credito > 0) l.push(`Crédito para as próximas compras: ${moedaRecibo(credito)}`);
  return l.join("\n");
}

/**
 * Extrato do fiado: compras (débito) e pagamentos (crédito) em ordem de data, com o saldo de cada linha.
 * c: cliente do contasAReceber; nomeDivida(d) → "V-0012", "Saldo anterior à virada"...
 */
export function movimentosDoExtrato(c, nomeDivida) {
  const mov = [
    ...c.dividas.map((d) => ({ data: d.data, ordem: 0, descricao: nomeDivida(d), debito: d.valor, credito: 0 })),
    ...c.recebimentos.map((r) => ({ data: r.data, ordem: 1, descricao: `Pagamento (${[...new Set(r.pagamentos.map((p) => nomeForma(p.forma)))].join(" + ")}${r.pagamentos.filter((p) => p.forma === "cheque").length > 1 ? `, ${r.pagamentos.filter((p) => p.forma === "cheque").length} cheques` : ""})`, debito: 0, credito: r.valor })),
    ...c.recebimentos.filter((r) => r.desconto > 0).map((r) => ({ data: r.data, ordem: 2, descricao: "Desconto no acerto", debito: 0, credito: r.desconto })),
  ].sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem);
  let saldo = 0;
  return mov.map((m) => { saldo = Math.round((saldo + m.debito - m.credito) * 100) / 100; return { ...m, saldo }; });
}

export function extratoHtml({ loja = {}, c, hoje, nomeDivida }) {
  const mov = movimentosDoExtrato(c, nomeDivida);
  const abertos = c.dividas.filter((d) => d.aberto > 0).sort((a, b) => a.data.localeCompare(b.data));
  return `${ESTILO}<div class="rb-folha">${topo(loja)}
    <p class="rb-titulo">EXTRATO DE CONTA · ${esc(c.cliente)}</p>
    <p>Posição em ${dataBR(hoje)} · em aberto <strong>${moedaRecibo(c.aberto)}</strong>${c.credito > 0 ? ` · crédito ${moedaRecibo(c.credito)}` : ""}</p>
    <table><thead><tr><th>Data</th><th>Descrição</th><th class="num">Compra</th><th class="num">Pagamento</th><th class="num">Saldo</th></tr></thead><tbody>
      ${mov.map((m) => `<tr><td>${dataBR(m.data)}</td><td>${esc(m.descricao)}</td><td class="num">${m.debito ? moedaRecibo(m.debito) : ""}</td><td class="num">${m.credito ? moedaRecibo(m.credito) : ""}</td><td class="num">${moedaRecibo(m.saldo)}</td></tr>`).join("")}
    </tbody></table>
    ${abertos.length ? `<p><strong>Em aberto:</strong></p><table><tbody>${abertos.map((d) => `<tr><td>${dataBR(d.data)}</td><td>${esc(nomeDivida(d))}${d.estado === "parcial" ? " (pago em parte)" : ""}</td><td class="num">${moedaRecibo(d.aberto)}</td></tr>`).join("")}</tbody></table>` : ""}
    <p class="rb-total">Total em aberto: ${moedaRecibo(c.aberto)}</p>
  </div>`;
}

export function extratoTexto({ loja = {}, c, hoje, nomeDivida }) {
  const abertos = c.dividas.filter((d) => d.aberto > 0).sort((a, b) => a.data.localeCompare(b.data));
  const pags = [...c.recebimentos].slice(-5);
  const l = [`*Extrato${loja.nome ? ` · ${loja.nome}` : ""}*`, `${c.cliente} · posição em ${dataBR(hoje)}`, ""];
  if (abertos.length) l.push("Em aberto:", ...abertos.map((d) => `• ${dataBR(d.data)} ${nomeDivida(d)}: ${moedaRecibo(d.aberto)}${d.estado === "parcial" ? " (pago em parte)" : ""}`), "");
  if (pags.length) l.push("Últimos pagamentos:", ...pags.map((r) => `• ${dataBR(r.data)}: ${moedaRecibo(r.valor)}${r.desconto ? ` + desconto ${moedaRecibo(r.desconto)}` : ""}`), "");
  l.push(`*Total em aberto: ${moedaRecibo(c.aberto)}*`);
  if (c.credito > 0) l.push(`Crédito: ${moedaRecibo(c.credito)}`);
  return l.join("\n");
}
