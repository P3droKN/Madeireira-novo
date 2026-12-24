// Ensaio: botão "Colocar dados de exemplo" na aba Estoque (só fora da produção), Estoque e Relatório do mês com
// números, nenhuma madeira contada negativa, e "Apagar dados de exemplo" tira só o que tem o código EX-.
import { createRequire } from "node:module";
const require = createRequire("/opt/node-tools/node_modules/");
const { chromium } = require("playwright");
const URL_ = "http://localhost:4321";
const ok = (cond, msg) => { console.log((cond ? "OK   " : "FALHA") + " " + msg); if (!cond) process.exitCode = 1; };
const db = async () => (await fetch(URL_ + "/__db")).json();
const ids = async (chave) => Object.keys((await db())["preview:" + chave] || {}); // ensaio: chaves com "preview:"
const H = { "content-type": "application/json", "x-senha": "pinho123" };
await fetch(URL_ + "/api/lancamento", { method: "POST", headers: H, body: JSON.stringify({ itens: [{ id: "REAL1", v: 2, conta: "energia", value: 99, competencia: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()), pagoCom: "gaveta" }] }) });

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" })).newPage();
page.on("dialog", (d) => d.accept()); page.on("pageerror", (e) => console.log("ERRO JS:", e.message));
await page.goto(URL_);
await page.fill("#senha-input", "pinho123"); await page.click("#senha-form button");
await page.waitForFunction(() => window.Caixa && window.Caixa.migradoV2);
await page.click("#btn-tab-estoque");
await page.waitForSelector("#est-ex-criar");
ok((await page.textContent("#est-ensaio")).includes("Ensaio"), "aba Estoque mostra o quadro do ensaio com \"Colocar dados de exemplo\"");
await page.click("#est-ex-criar");
await page.waitForSelector("#est-ex-apagar", { timeout: 60000 });
const lanc = await ids("madeireira_lancamentos");
ok(lanc.filter((i) => i.startsWith("EX-")).length > 40 && lanc.includes("REAL1"), `exemplos gravados (${lanc.filter((i) => i.startsWith("EX-")).length}) e o que já existia continua`);
await page.waitForSelector(".est-madeiras");
const pan = await page.textContent("#est-pan-conteudo");
ok(pan.includes("Total no estoque") && pan.includes("Cambará") && pan.includes("Pinus") && pan.includes("sem contagem"), "Panorama com números: total, cada madeira, Pinus sem contagem");
ok(await page.locator(".est-madeira.est-negativo").count() === 0, "nenhuma madeira negativa no panorama");
await page.click("#btn-tab-relatorios");
await page.click('.subtabs[data-grupo="relatorios"] .subtab[data-sub="dia"]');
await page.waitForSelector("#dia-despesas-mes table", { timeout: 15000 });
const diaTxt = await page.textContent("#tab-relatorios");
ok(["Dinheiro", "PIX Bradesco", "PIX PicPay", "Débito", "Crédito à vista", "Cheque", "Fiado"].every((f) => diaTxt.includes(f)), "Relatório do dia (hoje): vendas em todas as formas, com cheque e fiado");
ok(diaTxt.includes("Combustível") && diaTxt.includes("Recebido de fiado") && !/Nenhuma saída/.test(diaTxt), "Relatório do dia: saídas do dia e recebimento de fiado preenchidos");
await page.click('.subtabs[data-grupo="relatorios"] .subtab[data-sub="mes"]');
await page.waitForSelector("#dia-madeira-conteudo table", { timeout: 15000 });
const mad = await page.textContent("#dia-madeira-conteudo"), desp = await page.textContent("#dia-despesas-mes");
ok(mad.includes("Cambará") && mad.includes("Itaúba") && /\d,\d{3}/.test(mad), "Relatório do mês: m³ vendido e quanto tem, por madeira");
ok(desp.includes("Combustível") && desp.includes("Salários") && desp.includes("conserto do portão"), "Relatório do mês: despesas conta por conta");
await page.click("#btn-tab-estoque");
await page.waitForSelector("#est-ex-apagar");
await page.click("#est-ex-apagar");
await page.waitForSelector("#est-ex-criar");
await page.waitForFunction(() => !document.getElementById("est-ex-apagar"));
const depois = await ids("madeireira_lancamentos"), est = await ids("madeireira_estoque");
const cli = await ids("madeireira_clientes");
ok(!depois.some((i) => i.startsWith("EX-")) && !est.some((i) => i.startsWith("EX-")) && !cli.some((i) => i.startsWith("EX-")) && depois.includes("REAL1"), "Apagar dados de exemplo tira só os EX- (lançamentos, estoque e clientes; o resto fica)");
await browser.close();
