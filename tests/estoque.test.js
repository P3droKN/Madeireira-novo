import test from "node:test";
import assert from "node:assert/strict";
import {
  lerAbaDeEstoque, lerPlanilhaDeEstoque, madeiraDaAba, nomeMadeira, dataDaPlanilha, medidaDoItemVendido,
  panoramaDoEstoque, fechamentoDoMes, itemDeEstoqueValido, m3De,
} from "../lib/estoque.js";

// Aba no formato da planilha de estoque da loja (dados inventados)
function aba() {
  const vazio = () => Array(19).fill(null);
  const l = Array.from({ length: 28 }, vazio);
  l[1][11] = "DATA:"; l[1][14] = 46371;
  l[2][2] = "VIGAMENTO/PRANCHAS BRUTAS CAMBARÁ";
  l[3] = ["CM", "EXP", 5, 5, null, null, null, null, null, null, "EXP", 7.5, null, null, null, null, null, null, null];
  l[4] = [null, "LARG:", 10, 15, null, null, null, null, null, null, "LARG:", 15, null, null, null, null, null, null, null];
  l[8][1] = 3; l[8][10] = 3; l[8][2] = 10; l[8][11] = 2;   // 10 peças 5×10 de 3 m; 2 peças 7,5×15 de 3 m
  l[9][1] = 4.5; l[9][10] = 4.5; l[9][3] = 4;               // 4 peças 5×15 de 4,5 m
  l[23][1] = "LINEAR";
  l[27][8] = "TOTAL M3:"; l[27][11] = 0.15 + 0.135 + 0.0675;
  return l;
}

test("estoque: nomes das madeiras pela aba e grafia do catálogo", () => {
  assert.equal(madeiraDaAba("VIGAS-PRANCHAS ITAÚBA 4CM"), "Itaúba");
  assert.equal(madeiraDaAba("SARRAFO-RIPAS-TÁBUAS CAMBARÁ"), "Cambará");
  assert.equal(madeiraDaAba("TÁBUAS JEQUETIBÁ"), "Jequitibá");
  assert.equal(madeiraDaAba("RIPAS APLAINADAS CEDRO-ANGELIM"), "Cedro-Angelim");
  assert.equal(nomeMadeira("GARAPEIRA"), "Garapeira");
  assert.equal(dataDaPlanilha(46371), "2026-12-15");
  assert.equal(dataDaPlanilha("17/12/2026"), "2026-12-17");
});

test("estoque: lê a aba (peças por seção e comprimento) e confere com o total da planilha", () => {
  const r = lerAbaDeEstoque("VIGAS-PRANCHAS CAMBARÁ", aba());
  assert.equal(r.madeira, "Cambará");
  assert.equal(r.data, "2026-12-15");
  assert.equal(r.pecas, 16);
  assert.deepEqual(r.itens.map((i) => [i.esp, i.larg, i.comp, i.pecas]), [[5, 10, 3, 10], [5, 15, 4.5, 4], [7.5, 15, 3, 2]]);
  assert.equal(r.m3, 0.3525);
  assert.equal(r.m3Planilha, 0.3525);
  const p = lerPlanilhaDeEstoque([{ nome: "VIGAS-PRANCHAS CAMBARÁ", linhas: aba() }, { nome: "Resumo", linhas: [["x"]] }]);
  assert.equal(p.itens.length, 3);
  assert.equal(p.avisos.length, 1); // a aba "Resumo" ficou de fora
  const errada = aba(); errada[27][11] = 9;
  assert.match(lerPlanilhaDeEstoque([{ nome: "TÁBUAS CAMBARÁ", linhas: errada }]).avisos[0], /a planilha diz 9/);
});

test("estoque: m³ de cada item vendido (polegada = 2,5 cm), pinus por peça, roliço, beiral e produtos sem volume", () => {
  const a = medidaDoItemVendido({ itemId: "CAMBARA|2x4", quantidade: 10, comprimento: 3, quantidadeCobrada: 30 });
  assert.deepEqual([a.madeira, a.esp, a.larg, a.metros, a.pecas], ["Cambará", 5, 10, 30, 10]);
  assert.ok(Math.abs(a.m3 - 0.15) < 1e-9);
  const b = medidaDoItemVendido({ itemId: "PINUS|2x4x3.00", quantidade: 20 });
  assert.ok(Math.abs(b.m3 - 0.3) < 1e-9);
  assert.equal(b.metros, 60);
  assert.equal(medidaDoItemVendido({ itemId: "CEDRO_VERMELHO|1.5x3", quantidadeCobrada: 10 }).madeira, "Cedro");
  const c = medidaDoItemVendido({ itemId: "EUCALIPTO_ROLICO|11a13x2.50", quantidade: 4 });
  assert.ok(Math.abs(c.m3 - Math.PI * 0.06 ** 2 * 2.5 * 4) < 1e-9);
  const d = medidaDoItemVendido({ itemId: "BEIRAL_CEDRO|19cm", quantidade: 5, comprimento: 2, quantidadeCobrada: 10 });
  assert.ok(Math.abs(d.m3 - m3De(2, 19, 10, 1)) < 1e-9);
  assert.deepEqual(medidaDoItemVendido({ itemId: "MADEIRITE|12mm", quantidade: 4, unidade: "chapa" }, { MADEIRITE: "Madeirite" }), { outro: true, material: "Madeirite", quantidade: 4, unidade: "chapa" });
});

const venda = (data, itens, value = 100) => ({ v: 2, conta: "venda_produtos", competencia: data, value, ...(itens ? { itens } : {}) });

test("estoque: panorama (contagem no fim do dia, entradas, vendas, ajuste da nova contagem e Pinus sem contagem)", () => {
  const regs = [
    { id: "c1", tipo: "contagem", data: "2026-12-15", madeiras: ["Cambará", "Pinus"], itens: [{ madeira: "Cambará", esp: 5, larg: 10, comp: 3, pecas: 100 }] },
    { id: "e1", tipo: "entrada", data: "2026-12-20", itens: [{ madeira: "Cambará", esp: 5, larg: 10, comp: 3, pecas: 20 }] },
    { id: "x", tipo: "entrada", data: "2026-12-20", excluido: true, itens: [{ madeira: "Cambará", esp: 5, larg: 10, comp: 3, pecas: 999 }] },
  ];
  const lanc = [
    venda("2026-12-15", [{ itemId: "CAMBARA|2x4", quantidade: 1, comprimento: 3, quantidadeCobrada: 3 }]), // antes da contagem (mesmo dia)
    venda("2026-12-18", [{ itemId: "CAMBARA|2x4", quantidade: 10, comprimento: 3, quantidadeCobrada: 30 }]),
    venda("2026-12-19", [{ itemId: "PINUS|2x4x3.00", quantidade: 5 }]),
    venda("2026-12-19", null, 250),
    { ...venda("2026-12-19", [{ itemId: "CAMBARA|2x4", quantidade: 50, comprimento: 3, quantidadeCobrada: 150 }]), excluido: true },
  ];
  const p = panoramaDoEstoque(regs, lanc, { de: "2026-12-16", ate: "2026-12-31" });
  const cam = p.madeiras.find((m) => m.madeira === "Cambará");
  assert.deepEqual([cam.inicio, cam.entradas, cam.vendas, cam.ajustes, cam.fim], [1.5, 0.3, 0.15, 0, 1.65]);
  assert.equal(cam.secoes[0].rotulo, "5 × 10 cm");
  assert.equal(cam.secoes[0].metrosFim, 330);
  // Pinus: aba vazia na contagem = sem contagem (nada de estoque negativo); só as vendas aparecem
  const pin = p.madeiras.find((m) => m.madeira === "Pinus");
  assert.deepEqual([pin.conhecida, pin.vendas], [false, 0.075]);
  assert.equal(p.totais.fim, 1.65);
  assert.deepEqual(p.totais.semContagem, ["Pinus"]);
  assert.deepEqual(p.avisos.vendasSemItens, { n: 1, valor: 250 });
  // Dezembro inteiro: antes da 1ª contagem o estoque não é conhecido; a contagem do dia 15 é o ponto de partida
  const dez = panoramaDoEstoque(regs, lanc, { de: "2026-12-01", ate: "2026-12-31" }).madeiras.find((m) => m.madeira === "Cambará");
  assert.deepEqual([dez.conhecidaInicio, dez.vendas, dez.contagemInicial, dez.ajustes, dez.fim, dez.conhecida], [false, 0.165, 1.515, 0, 1.65, true]);
  // Novembro (antes de qualquer contagem): vendeu, mas o estoque é desconhecido
  const nov = panoramaDoEstoque(regs, [venda("2026-11-10", [{ itemId: "CAMBARA|2x4", quantidade: 1, comprimento: 3, quantidadeCobrada: 3 }])], { de: "2026-11-01", ate: "2026-11-30" });
  assert.deepEqual([nov.madeiras[0].conhecida, nov.madeiras[0].vendas, nov.totais.fim], [false, 0.015, 0]);
  // Nova contagem: substitui; a diferença é o ajuste
  const regs2 = [...regs, { id: "c2", tipo: "contagem", data: "2026-12-28", madeiras: ["Cambará"], itens: [{ madeira: "Cambará", esp: 5, larg: 10, comp: 3, pecas: 100 }] }];
  const cam2 = panoramaDoEstoque(regs2, lanc, { de: "2026-12-16", ate: "2026-12-31" }).madeiras.find((m) => m.madeira === "Cambará");
  assert.deepEqual([cam2.ajustes, cam2.fim], [-0.15, 1.5]);
});

test("estoque: venda em polegadas desconta da seção real mais parecida da contagem (2x4\" = 5 × 10 ~ 4,5 × 9,5)", () => {
  const regs = [{ id: "c1", tipo: "contagem", data: "2026-12-15", itens: [{ madeira: "Cambará", esp: 4.5, larg: 9.5, comp: 3, pecas: 100 }, { madeira: "Cambará", esp: 7.5, larg: 15, comp: 3, pecas: 10 }] }];
  const p = panoramaDoEstoque(regs, [venda("2026-12-18", [{ itemId: "CAMBARA|2x4", quantidade: 10, comprimento: 3, quantidadeCobrada: 30 }])], { de: "2026-12-16", ate: "2026-12-31" });
  const secs = p.madeiras[0].secoes;
  assert.equal(secs.length, 2); // nenhuma seção "5 × 10" negativa à parte
  const s = secs.find((x) => x.rotulo === "4,5 × 9,5 cm");
  assert.ok(Math.abs(s.vendas - 0.15) < 1e-9);
  assert.ok(s.fim > 0);
});

test("estoque: item de contagem ou entrada conferido", () => {
  assert.deepEqual(itemDeEstoqueValido({ madeira: "CAMBARÁ", esp: "5", larg: 10, comp: 3.5, pecas: 4 }), { madeira: "Cambará", produto: "", esp: 5, larg: 10, comp: 3.5, pecas: 4 });
  assert.throws(() => itemDeEstoqueValido({ madeira: "", esp: 5, larg: 10, comp: 3, pecas: 1 }), /madeira/);
  assert.throws(() => itemDeEstoqueValido({ madeira: "Cedro", esp: 5, larg: 10, comp: 30, pecas: 1 }), /Comprimento/);
  assert.throws(() => itemDeEstoqueValido({ madeira: "Cedro", esp: 5, larg: 10, comp: 3, pecas: 1.5 }), /peças/);
});

test("fechamento do mês: m³ por madeira (com Pinus), outros produtos, vendas sem itens e despesas conta por conta", () => {
  const lanc = [
    venda("2026-12-18", [{ itemId: "CAMBARA|2x4", quantidade: 10, comprimento: 3, quantidadeCobrada: 30 }, { itemId: "PINUS|2x4x3.00", quantidade: 20 }, { itemId: "MADEIRITE|12mm", quantidade: 4, unidade: "chapa" }], 500),
    venda("2026-12-19", null, 120),
    venda("2026-11-30", [{ itemId: "CAMBARA|2x4", quantidade: 99, comprimento: 3, quantidadeCobrada: 297 }]),
    { v: 2, conta: "combustivel", competencia: "2026-12-10", value: 300 },
    { v: 2, conta: "combustivel", competencia: "2026-12-20", value: 150 },
    { v: 2, conta: "salarios", competencia: "2026-12-05", value: 2500 },
    { v: 2, conta: "energia", competencia: "2026-12-05", value: 400 },
    { v: 2, conta: "outras_despesas", competencia: "2026-12-06", value: 40, description: "lanche" },
    { v: 2, conta: "compra_material", competencia: "2026-12-07", value: 9000 },
    { v: 2, conta: "cmv", competencia: "2026-12-07", value: 100 },
    { v: 2, conta: "combustivel", competencia: "2026-12-07", value: 999, excluido: true },
  ];
  const f = fechamentoDoMes(lanc, "2026-12", { nomesMateriais: { MADEIRITE: "Madeirite" } });
  assert.deepEqual(f.vendas, { quantidade: 2, total: 620 });
  assert.deepEqual(f.madeiras.map((m) => [m.madeira, m.m3, m.metros]), [["Pinus", 0.3, 60], ["Cambará", 0.15, 30]]);
  assert.equal(f.m3Total, 0.45);
  assert.deepEqual(f.outrosProdutos, [{ material: "Madeirite", quantidade: 4, unidade: "chapa" }]);
  assert.deepEqual(f.vendasSemItens, { quantidade: 1, valor: 120 });
  // Na ordem do plano de contas, uma linha por conta (nada de "Operacionais" juntando tudo); sem CMV nem estorno
  assert.deepEqual(f.despesas.map((d) => [d.nome, d.total, d.lancamentos]), [["Salários", 2500, 1], ["Energia", 400, 1], ["Combustível", 450, 2], ["Outros", 40, 1]]);
  assert.deepEqual(f.despesas.find((d) => d.conta === "outras_despesas").descricoes, [{ descricao: "lanche", total: 40 }]);
  assert.equal(f.totalDespesas, 3390);
  assert.deepEqual(f.aParte.map((d) => [d.nome, d.total]), [["Compra de madeira e materiais", 9000]]);
});

test("dados de exemplo: recusam a produção; no ensaio geram contagem, entradas, vendas e despesas com o código EX-", async () => {
  const { criarExemplos, apagarExemplos, contarExemplos, gerarExemplos } = await import("../api/_exemplo.js");
  const kvFalso = { hgetall: async () => ({}), hset: async () => { throw new Error("não devia gravar"); }, hdel: async () => {} };
  await assert.rejects(() => criarExemplos(kvFalso, { ambiente: "production", lancamentos: "l", estoque: "e" }), /só existem no ensaio/);
  await assert.rejects(() => apagarExemplos(kvFalso, { ambiente: "production", lancamentos: "l", estoque: "e" }), /só existem no ensaio/);
  assert.deepEqual(await contarExemplos(kvFalso, { ambiente: "production" }), { permitido: false, quantidade: 0 });
  const g = gerarExemplos("2026-12-21");
  assert.ok(g.lancamentos.every((l) => l.id.startsWith("EX-")) && g.registros.every((r) => r.id.startsWith("EX-")));
  assert.ok(g.lancamentos.every((l) => l.competencia <= "2026-12-21" && l.competencia >= "2026-11-01"));
  const vendas = g.lancamentos.filter((l) => l.conta === "venda_produtos");
  assert.ok(vendas.length > 20 && vendas.some((v) => !v.itens) && vendas.some((v) => v.itens?.some((i) => i.itemId.startsWith("PINUS"))));
  assert.ok(g.lancamentos.some((l) => l.conta === "combustivel") && g.lancamentos.some((l) => l.conta === "salarios"));
  const p = panoramaDoEstoque(g.registros, g.lancamentos, { de: "2026-12-01", ate: "2026-12-21" });
  assert.ok(p.totais.fim > 0 && p.madeiras.filter((m) => m.conhecida).every((m) => m.fim > 0), "nenhuma madeira contada fica negativa");
  assert.ok(p.madeiras.find((m) => m.madeira === "Pinus").conhecida === false);
  const f = fechamentoDoMes(g.lancamentos, "2026-12");
  assert.ok(f.m3Total > 0 && f.despesas.length > 5);
});
