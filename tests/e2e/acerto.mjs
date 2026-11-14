// Acerto do fiado (entrega 4): desconto no acerto (só o dono; não entra no caixa; DRE "Descontos concedidos"),
// recibo depois de receber (imprimir e WhatsApp), recibo de novo pela ficha, extrato (imprimir e WhatsApp).
import { createRequire } from "node:module";
const require = createRequire("/opt/node-tools/node_modules/");
const { chromium } = require("playwright");
const URL = "http://localhost:4321";
const H = { "content-type": "application/json", "x-senha": "pinho123" };
const nb = (s) => (s || "").replace(/ /g, " ").replace(/\s+/g, " ");
const ok = (cond, msg) => { console.log((cond ? "OK   " : "FALHA") + " " + msg); if (!cond) process.exitCode = 1; };
const lanc = async () => Object.values((await (await fetch(URL + "/__db")).json()).madeireira_lancamentos || {}).map((x) => JSON.parse(x)).filter((l) => !l.excluido);
const api = async (nome, { m = "GET", b, h = H } = {}) => { const r = await fetch(URL + "/api/" + nome, { method: m, headers: { "content-type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, corpo: await r.json().catch(() => null) }; };
const hoje = new Date().toLocaleDateString("sv", { timeZone: "America/Sao_Paulo" });

await api("config", { m: "POST", b: { financeiro: { impressao: { nome: "MERCADO DA MADEIRA", telefone: "41 3273-4849" } } } });
const cli = (await api("clientes", { m: "POST", b: { cliente: { nome: "Construtora Silva", telefone: "(47) 98888-1000" } } })).corpo.cliente;
const venda = (id, valor, numero) => ({ id, v: 2, conta: "venda_produtos", value: valor, competencia: hoje, description: "Venda", clienteId: cli.id, cliente: cli.nome, pagamentos: [{ forma: "fiado", valor }] });
await api("lancamento", { m: "POST", b: { itens: [venda("S1", 600)] } });
await api("lancamento", { m: "POST", b: { itens: [venda("S2", 400)] } });
const ana = (await api("funcionarios", { m: "POST", b: { funcionario: { nome: "Ana", pin: "1234" } } })).corpo.funcionario;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 950 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
await ctx.route("https://wa.me/**", (r) => r.fulfill({ contentType: "text/html", body: "<p>WhatsApp (simulado)</p>" }));
const page = await ctx.newPage();
await page.addInitScript(() => { window.__impressoes = []; window.print = () => window.__impressoes.push(document.getElementById("impressao-via").innerHTML); });
const dialogos = [];
page.on("dialog", async (d) => { dialogos.push(nb(d.message())); await d.accept(); });
page.on("pageerror", (e) => console.log("ERRO JS:", e.message));
await page.goto(URL);
await page.fill("#senha-input", "pinho123"); await page.click("#senha-form button");
await page.waitForFunction(() => window.Caixa && window.Caixa.itens.length >= 2);
await page.evaluate(() => window.Clientes.carregar());
const sub = (g, s) => page.click(`.subtabs[data-grupo="${g}"] .subtab[data-sub="${s}"]`);
const abrirReceber = async () => {
  await page.click("#btn-tab-caixa"); await sub("caixa", "receber");
  await page.locator("#rc-tabela tr[data-chave]", { hasText: "Construtora Silva" }).locator('[data-rc="receber"]').click();
  await page.waitForSelector("#modal-receber", { state: "visible" });
};

// 1. Desconto no acerto: deve R$ 1.000, paga R$ 970, o dono perdoa R$ 30
await abrirReceber();
ok(await page.isVisible("#rc-desconto"), "dono vê o campo Desconto no acerto");
await page.fill("#rc-valor", "970"); await page.dispatchEvent("#rc-valor", "input");
await page.fill("#rc-desconto", "40"); await page.dispatchEvent("#rc-desconto", "input");
dialogos.length = 0;
await page.click("#rc-receber-form button[type=submit]");
await page.waitForTimeout(300);
ok(dialogos.some((d) => d.includes("Desconto máximo: R$ 30,00")) && (await lanc()).every((l) => l.conta !== "recebimento"), "desconto maior que o que falta: avisa e não grava");
await page.fill("#rc-desconto", "30"); await page.dispatchEvent("#rc-desconto", "input");
const prev = nb(await page.textContent("#rc-previa"));
ok(prev.includes("Ficam pagos") && prev.includes("Desconto no acerto: R$ 30,00") && prev.includes("Continua em aberto: R$ 0,00"), `prévia com o desconto (${prev})`);
await page.click("#rc-receber-form button[type=submit]");
await page.waitForSelector("#modal-recibo", { state: "visible" });
const msg = nb(await page.textContent("#rb-msg"));
ok(msg.includes("Recebido R$ 970,00 de Construtora Silva") && msg.includes("Desconto no acerto: R$ 30,00") && msg.includes("Quitado!"), `janela do recibo: ${msg}`);
const rec = (await lanc()).find((l) => l.conta === "recebimento");
ok(rec.value === 970 && rec.desconto === 30 && rec.pagamentos[0].valor === 970, "gravado: R$ 970 recebidos (no caixa) + R$ 30 de desconto (fora do caixa)");

// 2. Recibo: imprimir e WhatsApp
await page.click("#rb-imprimir");
let folha = nb(await page.evaluate(() => window.__impressoes.at(-1).replace(/<style[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ")));
ok(folha.includes("RECIBO") && folha.includes("MERCADO DA MADEIRA") && folha.includes("Recebemos de Construtora Silva a quantia de R$ 970,00") && folha.includes("Desconto no acerto R$ 30,00")
  && folha.includes("V-0001 R$ 600,00") && folha.includes("V-0002 R$ 400,00") && folha.includes("Nada mais em aberto"), "recibo impresso: loja, cliente, valor, formas, desconto, pedidos pagos e saldo");
const [aba] = await Promise.all([ctx.waitForEvent("page"), page.click("#rb-whats")]);
const url = decodeURIComponent(aba.url());
ok(url.startsWith("https://wa.me/5547988881000") && url.includes("*Recibo · MERCADO DA MADEIRA*") && url.includes("Recebemos *R$ 970,00*"), "recibo no WhatsApp do cliente");
await aba.close();
await page.click("#rb-fechar");

// 3. DRE: Descontos concedidos R$ 30; caixa (gaveta) só com os R$ 970
await page.click("#btn-tab-relatorios"); await sub("relatorios", "dre");
await page.waitForSelector("#fin-dre-conteudo");
ok(nb(await page.textContent("#fin-dre-conteudo")).includes("Descontos concedidos −R$ 30,00") || nb(await page.textContent("#fin-dre-conteudo")).includes("Descontos concedidos -R$ 30,00"), "DRE: (−) Descontos concedidos R$ 30,00");

// 4. Nova compra; recibo de novo pela ficha; extrato (imprimir e WhatsApp)
await api("lancamento", { m: "POST", b: { itens: [venda("S3", 250)] } });
await page.evaluate(() => window.Caixa.recarregar());
await page.click("#btn-tab-caixa"); await sub("caixa", "receber");
await page.locator("#rc-tabela tr[data-chave]", { hasText: "Construtora Silva" }).locator("td").first().click();
await page.waitForSelector("#rc-pagamentos-hist [data-rc-recibo]");
await page.click("#rc-pagamentos-hist [data-rc-recibo]");
await page.waitForSelector("#modal-recibo", { state: "visible" });
await page.click("#rb-imprimir");
folha = nb(await page.evaluate(() => window.__impressoes.at(-1).replace(/<style[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ")));
ok(folha.includes("R$ 970,00") && folha.includes("Nada mais em aberto"), "🧾 Recibo pela ficha: o mesmo recibo, com o saldo da época (a compra de depois não entra)");
await page.click("#rb-fechar");
await page.click('[data-rc="extrato"]');
folha = nb(await page.evaluate(() => window.__impressoes.at(-1).replace(/<style[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ")));
ok(folha.includes("EXTRATO DE CONTA · Construtora Silva") && folha.includes("V-0001 R$ 600,00") && folha.includes("Desconto no acerto") && folha.includes("Total em aberto: R$ 250,00"),
  "extrato impresso: compras, pagamentos, desconto e saldo (em aberto R$ 250)");
const [aba2] = await Promise.all([ctx.waitForEvent("page"), page.click('[data-rc="extrato-whats"]')]);
const url2 = decodeURIComponent(aba2.url());
ok(url2.includes("*Extrato · MERCADO DA MADEIRA*") && url2.includes("V-0003: R$ 250,00") && url2.includes("*Total em aberto: R$ 250,00*"), "extrato no WhatsApp");
await aba2.close();

// 5. Funcionário: sem desconto (tela e servidor)
const f = await ctx.newPage();
f.on("dialog", (d) => d.accept());
await f.goto(URL + "/funcionarios");
await f.waitForFunction(() => document.querySelectorAll("#pin-nome option").length >= 2);
await f.selectOption("#pin-nome", ana.id); await f.fill("#pin-input", "1234"); await f.click("#pin-form button");
await f.waitForSelector("#modal-pin", { state: "hidden" });
const token = await f.evaluate(() => JSON.parse(localStorage.getItem("madeireira_sessao_func")).token);
const r403 = await api("lancamento", { m: "POST", h: { "x-sessao": token }, b: { itens: [{ id: "RF1", v: 2, conta: "recebimento", value: 200, desconto: 50, competencia: hoje, description: "x", clienteId: cli.id, cliente: cli.nome, pagamentos: [{ forma: "dinheiro", valor: 200 }] }] } });
ok(r403.status === 403 && r403.corpo.error.includes("só o dono"), "funcionário: desconto no acerto recusado pelo servidor");
await f.evaluate(() => window.Clientes.carregar());
await f.click("#btn-tab-orcamentos"); await f.click('#co-subtabs .subtab[data-co="clientes"]');
await f.locator('label:has(input[name="cli-filtro"][value="devendo"])').click();
await f.locator("#co-clientes #rc-tabela tr[data-chave]", { hasText: "Construtora Silva" }).locator('[data-rc="receber"]').click();
await f.waitForSelector("#modal-receber", { state: "visible" });
ok(!(await f.isVisible("#rc-desconto")), "funcionário: o campo de desconto não aparece");

await browser.close();
