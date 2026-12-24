// Estoque (dono e gerente): importar a planilha de contagem (.xls gerado aqui, com dados inventados), entrada de
// madeira, vendas saindo do estoque, panorama (mês, período, mês a mês), fechamento do mês com despesas conta por
// conta e impressão; o gerente entra com o PIN e vê só a aba Estoque a mais; funcionário comum não vê.
import { createRequire } from "node:module";
import { writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire("/opt/node-tools/node_modules/");
const { chromium } = require("playwright");
const raiz = new URL("../../", import.meta.url).pathname;
// O mesmo leitor de planilhas que a tela usa (vendor/), carregado como script do navegador
const XLSX = new Function(readFileSync(join(raiz, "vendor/xlsx.full.min.js"), "utf8") + ";return XLSX;")();
const URL_ = "http://localhost:4321";
const H = { "content-type": "application/json", "x-senha": "pinho123" };
const ok = (cond, msg) => { console.log((cond ? "OK   " : "FALHA") + " " + msg); if (!cond) process.exitCode = 1; };
const api = async (nome, { m = "GET", b, h = H } = {}) => {
  const r = await fetch(URL_ + "/api/" + nome, { method: m, headers: { "content-type": "application/json", ...h }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};
const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const mes = hoje.slice(0, 7);
const dia = (d) => `${mes}-${String(d).padStart(2, "0")}`;
const diaPassado = Math.min(2, Number(hoje.slice(8)));

// Planilha inventada no formato da loja: Cambará (vigas) e Pinus vazio
function aba(produto, celulas, total) {
  const l = Array.from({ length: 28 }, () => Array(19).fill(null));
  l[1][11] = "DATA:"; l[1][14] = (Date.UTC(...dia(diaPassado).split("-").map((v, i) => Number(v) - (i === 1 ? 1 : 0))) - Date.UTC(1899, 11, 30)) / 86400000;
  l[2][2] = produto;
  l[3] = ["CM", "EXP", 5, 5, null, null, null, null, null, null, "EXP", 7.5, null, null, null, null, null, null, null];
  l[4] = [null, "LARG:", 10, 15, null, null, null, null, null, null, "LARG:", 15, null, null, null, null, null, null, null];
  l[8][1] = 3; l[8][10] = 3; l[9][1] = 4.5; l[9][10] = 4.5;
  for (const [r, c, v] of celulas) l[r][c] = v;
  l[23][1] = "LINEAR"; l[27][8] = "TOTAL M3:"; l[27][11] = total;
  return XLSX.utils.aoa_to_sheet(l);
}
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, aba("VIGAMENTO/PRANCHAS BRUTAS CAMBARÁ", [[8, 2, 100], [9, 3, 4], [8, 11, 2]], 1.5 + 0.135 + 0.0675), "VIGAS-PRANCHAS CAMBARÁ");
XLSX.utils.book_append_sheet(wb, aba("TÁBUAS BRUTAS PINUS", [], 0), "TÁBUAS PINUS");
const arquivo = join(tmpdir(), "estoque-teste.xls");
writeFileSync(arquivo, XLSX.write(wb, { type: "buffer", bookType: "xls" }));

// Movimento do mês: vendas com itens (Cambará 2x4 = 5×10 cm e Pinus por peça), uma sem itens e despesas
await api("precos", { m: "POST", b: { alteracoes: { "CAMBARA|2x4|BRUTO": 12, "PINUS|2x4x3.00|BRUTO": 30 } } });
const venda = (id, d, itens, value) => ({ id, v: 2, conta: "venda_produtos", value, competencia: d, pagamentos: [{ forma: "dinheiro", valor: value }], ...(itens ? { itens } : {}) });
const desp = (id, conta, value, extra = {}) => ({ id, v: 2, conta, value, competencia: hoje, pagoCom: "gaveta", ...extra });
let r = await api("lancamento", { m: "POST", b: { itens: [
  venda("V1", hoje, [{ itemId: "CAMBARA|2x4", acabamento: "BRUTO", quantidade: 10, comprimento: 3, vendaTotal: 360 }, { itemId: "PINUS|2x4x3.00", acabamento: "BRUTO", quantidade: 5, vendaTotal: 150 }], 510),
  venda("V2", hoje, null, 80),
  desp("D1", "combustivel", 300), desp("D2", "combustivel", 120), desp("D3", "salarios", 2500), desp("D4", "energia", 400),
  desp("D5", "outras_despesas", 35, { description: "conserto do portão" }),
] } });
ok(r.status === 200, `vendas e despesas de teste gravadas (${r.status} ${JSON.stringify(r.corpo?.error || "")})`);

const browser = await chromium.launch();
const dialogos = [];
async function abrirPagina(caminho, largura = 1280) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await ctx.newPage();
  page.on("dialog", async (d) => { dialogos.push(d.message()); await d.accept(); });
  page.on("pageerror", (e) => console.log("ERRO JS:", e.message));
  await page.goto(URL_ + caminho);
  return page;
}

// 1. Dono: aba Estoque sem contagem avisa; importa a planilha
const dono = await abrirPagina("/");
await dono.fill("#senha-input", "pinho123"); await dono.click("#senha-form button");
await dono.waitForFunction(() => window.Caixa && window.Caixa.migradoV2);
await dono.click("#btn-tab-estoque");
await dono.waitForSelector("#est-pan-conteudo .aviso");
ok((await dono.textContent("#est-pan-conteudo")).includes("Ainda não há contagem"), "sem contagem: o panorama manda importar a planilha");
await dono.click('[data-est-sub="registros"]');
await dono.setInputFiles("#est-arquivo", arquivo);
await dono.waitForSelector("#est-cont-salvar");
const prev = await dono.textContent("#est-importacao");
ok(prev.includes("Cambará") && prev.includes("Pinus") && prev.includes("1,703") && prev.includes("confere") && prev.includes("vazia") && prev.includes("sem contagem"), "prévia: Cambará 1,703 m³ conferido com o total da planilha; aba do Pinus vazia fica sem contagem (não zera)");
ok(await dono.inputValue("#est-cont-data") === dia(diaPassado), "a data vem da planilha (dá para corrigir)");
await dono.click("#est-cont-salvar");
await dono.waitForFunction(() => document.getElementById("est-importacao").textContent.includes("salva"));
await dono.waitForSelector("#est-lista table");
ok((await dono.textContent("#est-lista")).includes("Contagem"), "a contagem aparece em Registros");

// 2. Entrada de madeira (Pinus chegou)
await dono.fill(".est-ent-madeira", "pinus"); await dono.fill(".est-ent-esp", "5"); await dono.fill(".est-ent-larg", "10");
await dono.fill(".est-ent-comp", "3"); await dono.fill(".est-ent-pecas", "100");
ok((await dono.textContent(".est-ent-m3")).includes("1,500"), "entrada: calcula o m³ da linha (5 × 10 cm × 3 m × 100 = 1,500)");
await dono.fill("#est-ent-forn", "Serraria Teste");
await dono.click("#est-ent-salvar");
await dono.waitForFunction(() => document.querySelectorAll("#est-lista tbody tr:not([hidden])").length >= 2);
ok(dialogos.some((d) => d.includes("Entrada salva")), "entrada salva");

// 3. Panorama do mês
await dono.click('[data-est-sub="panorama"]');
await dono.waitForSelector(".tabela-estoque");
const pan = (await api(`estoque?de=${mes}-01&ate=${hoje}`)).corpo.panorama;
const cam = pan.madeiras.find((m) => m.madeira === "Cambará"), pin = pan.madeiras.find((m) => m.madeira === "Pinus");
ok(cam && Math.abs(cam.vendas - 0.15) < 1e-6 && Math.abs(cam.fim - (1.7025 - 0.15)) < 1e-6, `Cambará: vendeu 0,150 m³ (10 × 3 m de 2x4"), fim ${cam?.fim}`);
ok(pin && Math.abs(pin.entradas - 1.5) < 1e-6 && Math.abs(pin.vendas - 0.075) < 1e-6 && pin.conhecida === false, "Pinus (sem contagem): mostra entrou 1,500 e vendeu 0,075, sem inventar estoque negativo");
ok(Math.abs(pan.totais.fim - (1.7025 - 0.15)) < 1e-6 && pan.totais.semContagem.includes("Pinus"), "total no estoque só das madeiras contadas; Pinus avisado como sem contagem");
const telaPan = await dono.textContent("#est-pan-conteudo");
ok(!/−\s*0,075 m³|-0,075/.test(telaPan.replace(/Vendido[\s\S]*?\n/, "")) && telaPan.includes("sem contagem"), "tela: nenhum estoque negativo; Pinus marcado sem contagem");
ok(pan.avisos.vendasSemItens.n === 1 && pan.avisos.vendasSemItens.valor === 80, "venda sem itens avisada (R$ 80), fora do m³");
await dono.click('tr[data-est-abrir="Cambará"]');
await dono.waitForSelector(".est-secao");
ok((await dono.textContent(".tabela-estoque")).includes("5 × 10 cm"), "clicar na madeira abre as seções");
await dono.click('#est-visao label:has-text("Mês a mês")');
await dono.waitForFunction(() => document.getElementById("est-pan-conteudo").textContent.includes("Vendido por mês"));
ok((await dono.textContent("#est-pan-conteudo")).includes("Estoque no fim de cada mês"), "mês a mês: vendido, entradas e estoque no fim de cada mês");

// 4. Fechamento do mês
await dono.click('[data-est-sub="fechamento"]');
await dono.waitForFunction(() => document.getElementById("est-fech-conteudo").textContent.includes("conta por conta"));
const f = (await api(`fechamento?mes=${mes}`)).corpo;
ok(Math.abs(f.m3Total - 0.225) < 1e-6 && f.madeiras.map((m) => m.madeira).join() === "Cambará,Pinus", "fechamento: m³ vendido por madeira, inclusive o Pinus");
ok(JSON.stringify(f.despesas.map((d) => [d.nome, d.total])) === JSON.stringify([["Salários", 2500], ["Energia", 400], ["Combustível", 420], ["Outros", 35]]), "despesas conta por conta (Combustível somado, separado de Energia e Salários)");
const textoFech = await dono.textContent("#est-fech-conteudo");
ok(textoFech.includes("conserto do portão") && textoFech.includes("3.355,00"), "\"Outros\" mostra o que foi; total das despesas R$ 3.355,00");
ok(!textoFech.includes("V1") && !textoFech.includes("Dinheiro"), "sem venda a venda no fechamento");
await dono.click("#est-fech-imprimir");
const quadro = await dono.waitForFunction(() => [...document.querySelectorAll("iframe")].some((q) => q.contentDocument?.body?.textContent.includes("Despesas do mês")), null, { timeout: 5000 }).catch(() => null);
ok(Boolean(quadro), "Imprimir: monta a folha A4 com o fechamento");

// 4b. Relatórios › Mês: resumo da madeira (vendido e quanto tem) e despesas conta por conta
await dono.click("#btn-tab-relatorios");
await dono.click('.subtabs[data-grupo="relatorios"] .subtab[data-sub="mes"]');
await dono.waitForSelector("#dia-madeira-conteudo table", { timeout: 15000 });
const madMes = await dono.textContent("#dia-madeira-conteudo");
ok(madMes.includes("Cambará") && madMes.includes("0,150") && madMes.includes("Pinus") && madMes.includes("0,075"), "Relatório do mês: m³ vendido de cada madeira (Cambará 0,150; Pinus 0,075)");
ok(madMes.includes("1,553") && madMes.includes("sem contagem"), "Relatório do mês: quanto tem no estoque de cada madeira (Pinus: sem contagem)");
const despMes = await dono.textContent("#dia-despesas-mes");
ok(despMes.includes("Combustível") && despMes.includes("Energia") && despMes.includes("Salários") && despMes.includes("3.355,00"), "Relatório do mês: despesas conta por conta no lugar das saídas agrupadas");

// 5. Gerente: Ana (gerente) vê a aba Estoque; Beto (comum) não vê e a rota recusa
await api("funcionarios", { m: "POST", b: { funcionario: { nome: "Ana Gerente", pin: "1234" } } });
await api("funcionarios", { m: "POST", b: { funcionario: { nome: "Beto", pin: "5678" } } });
const lista = (await api("funcionarios")).corpo.funcionarios;
const ana = lista.find((x) => x.nome === "Ana Gerente"), beto = lista.find((x) => x.nome === "Beto");
await dono.click("#btn-tab-ajustes"); await dono.click('.subtabs[data-grupo="ajustes"] .subtab[data-sub="funcionarios"]');
await dono.waitForSelector(`[data-func-gerente="${ana.id}"]`);
await dono.click(`[data-func-gerente="${ana.id}"]`);
await dono.waitForFunction((id) => document.querySelector(`[data-func-gerente="${id}"]`)?.textContent.includes("Tirar"), ana.id);
ok((await api("funcionarios")).corpo.funcionarios.find((x) => x.id === ana.id).gerente === true, "Ajustes › Funcionários: \"Tornar gerente\" marca a Ana");

const tokenDe = async (id, pin) => (await api("sessao", { m: "POST", h: {}, b: { id, pin } })).corpo.token;
const tAna = await tokenDe(ana.id, "1234"), tBeto = await tokenDe(beto.id, "5678");
ok((await api(`estoque?de=${mes}-01&ate=${hoje}`, { h: { "x-sessao": tAna } })).status === 200 && (await api(`fechamento?mes=${mes}`, { h: { "x-sessao": tAna } })).status === 200, "gerente: lê o estoque e o fechamento");
ok((await api(`estoque?de=${mes}-01&ate=${hoje}`, { h: { "x-sessao": tBeto } })).status === 403 && (await api(`fechamento?mes=${mes}`, { h: { "x-sessao": tBeto } })).status === 403, "funcionário comum: a rota recusa (403)");
const fAna = (await api("getFinance", { h: { "x-sessao": tAna } })).corpo;
ok(fAna.gerente === true && !fAna.financeItems.some((l) => l.conta === "salarios"), "gerente continua sem a lista de lançamentos (só os números prontos do estoque)");

const telaAna = await abrirPagina("/funcionarios");
await telaAna.waitForSelector("#modal-pin", { state: "visible" });
await telaAna.waitForFunction(() => document.querySelectorAll("#pin-nome option").length >= 3);
await telaAna.selectOption("#pin-nome", { label: "Ana Gerente" });
await telaAna.fill("#pin-input", "1234"); await telaAna.click("#pin-form button");
await telaAna.waitForFunction(() => window.GERENTE === true);
ok(await telaAna.isVisible("#btn-tab-estoque") && await telaAna.isHidden("#btn-tab-caixa"), "gerente em /funcionarios: vê Estoque, não vê Caixa");
await telaAna.click("#btn-tab-estoque");
await telaAna.waitForSelector(".tabela-estoque");
await telaAna.click('[data-est-sub="registros"]');
await telaAna.waitForSelector(".est-ent-madeira");
await telaAna.fill(".est-ent-madeira", "Cambará"); await telaAna.fill(".est-ent-esp", "5"); await telaAna.fill(".est-ent-larg", "10");
await telaAna.fill(".est-ent-comp", "3"); await telaAna.fill(".est-ent-pecas", "10");
await telaAna.click("#est-ent-salvar");
await telaAna.waitForFunction(() => document.getElementById("est-lista").textContent.includes("Ana Gerente (gerente)"));
ok(true, "gerente lança entrada (fica \"Ana Gerente (gerente)\")");

const telaBeto = await abrirPagina("/funcionarios");
await telaBeto.waitForSelector("#modal-pin", { state: "visible" });
await telaBeto.waitForFunction(() => document.querySelectorAll("#pin-nome option").length >= 3);
await telaBeto.selectOption("#pin-nome", { label: "Beto" });
await telaBeto.fill("#pin-input", "5678"); await telaBeto.click("#pin-form button");
await telaBeto.waitForFunction(() => window.GERENTE === false);
ok(await telaBeto.isHidden("#btn-tab-estoque"), "funcionário comum: sem a aba Estoque");

// 6. Tirar gerente vale na hora; excluir registro
await api("funcionarios", { m: "POST", b: { funcionario: { id: ana.id, gerente: false } } });
ok((await api(`fechamento?mes=${mes}`, { h: { "x-sessao": tAna } })).status === 403, "tirar o gerente vale na hora (a sessão dela perde o estoque)");
const regs = (await api(`estoque?de=${mes}-01&ate=${hoje}`)).corpo.registros;
const entradaAna = regs.find((x) => x.por.includes("Ana"));
await api(`estoque?id=${entradaAna.id}`, { m: "DELETE" });
const pan2 = (await api(`estoque?de=${mes}-01&ate=${hoje}`)).corpo.panorama;
ok(Math.abs(pan2.madeiras.find((m) => m.madeira === "Cambará").entradas) < 1e-9, "registro excluído sai das contas");
const bk = (await api("backup")).corpo;
ok(bk.chaves.madeireira_estoque && Object.keys(bk.chaves.madeireira_estoque).length === 3, "o backup leva o estoque (contagem e entradas)");

// Celular: nada vaza para os lados
const cel = await abrirPagina("/", 390);
await cel.fill("#senha-input", "pinho123"); await cel.click("#senha-form button");
await cel.waitForFunction(() => window.Caixa && window.Caixa.migradoV2);
await cel.click("#btn-tab-estoque"); await cel.waitForSelector(".tabela-estoque");
for (const sub of ["panorama", "registros", "fechamento"]) {
  await cel.click(`[data-est-sub="${sub}"]`); await cel.waitForTimeout(400);
  ok(await cel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `celular (390px): ${sub} sem rolagem lateral`);
}
await browser.close();
