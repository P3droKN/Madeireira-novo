// Dados de exemplo para o ENSAIO (nunca na produção): enchem o mês passado e o atual com uma contagem, entradas de
// madeira, vendas de várias madeiras e despesas, para ver o Estoque e o Relatório do mês com números.
// Tudo leva o código "EX-" e sai com "Apagar dados de exemplo" (o resto do ensaio fica como está).
import { erro, salvarLancamentos, desembrulhar } from "./_dados.js";
import { lerCustos } from "./_lib.js";
import { montarCatalogo } from "../lib/catalogo.js";
import { hojeSP } from "../lib/datas.js";
import { somarDias } from "../lib/orcamentos.js";

const PREFIXO = "EX-";

// Sorteio repetível (os mesmos dados toda vez)
function sorteador(semente) {
  let s = semente >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const mesAnterior = (mes) => { const [a, m] = mes.split("-").map(Number); const d = new Date(Date.UTC(a, m - 2, 1)); return d.toISOString().slice(0, 7); };
const dia = (mes, d) => `${mes}-${String(d).padStart(2, "0")}`;
const diasDoMes = (mes) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };

// Contagem fictícia: seções em cm e comprimentos como na planilha da loja
const CONTAGEM = {
  "Cambará": [[2.5, 10], [2.5, 15], [2.5, 20], [2.5, 30], [5, 7.5], [5, 10], [5, 15], [7.5, 15], [7.5, 20]],
  "Cedro": [[2.5, 5], [2.5, 10], [2.5, 15], [5, 10], [5, 15], [7.5, 15]],
  "Itaúba": [[2.5, 10], [2.5, 30], [5, 10], [5, 15], [7.5, 7.5]],
  "Jequitibá": [[2.5, 15], [2.5, 25], [2.5, 30]],
  "Garapeira": [[5, 15], [7.5, 15]],
};
const COMPRIMENTOS = [2.5, 3, 3.5, 4, 4.5, 5, 6];

// Vendas fictícias: itens do catálogo (madeira por metro, pinus por peça, roliço, chapa, deck)
const ITENS_VENDA = [
  ["CAMBARA|2x4", 6, 30, true], ["CAMBARA|1x12", 4, 16, true], ["CAMBARA|3x6", 2, 10, true], ["CAMBARA|2x3", 10, 40, true], ["CAMBARA|1x4", 10, 60, true],
  ["CEDRO_MESCLADO|1x2", 20, 80, true], ["CEDRO_MESCLADO|2x4", 5, 20, true], ["CEDRO_VERMELHO|1x6", 6, 25, true],
  ["ITAUBA|2x6", 4, 12, true], ["ITAUBA|1x12", 3, 10, true], ["ITAUBA|3x3", 4, 10, true],
  ["JEQUITIBA|1x10", 4, 15, true], ["JEQUITIBA|1x12", 3, 8, true],
  ["PINUS|2x4x3.00", 10, 40, false], ["PINUS|1x4x2.50", 15, 50, false], ["PINUS|2x2x3.00", 10, 40, false],
  ["EUCALIPTO_ROLICO|11a13x2.50", 5, 20, false], ["MADEIRITE|12mm", 2, 8, false], ["DECK|ITAUBA_10cm", 8, 25, false],
];
const FORMAS = ["dinheiro", "pix_bradesco", "pix_bradesco", "debito", "credito", "pix_picpay"];
const DESPESAS = [
  ["salarios", 3200, 5, "Salário (exemplo)"], ["salarios", 2800, 5, "Salário (exemplo)"], ["combustivel", 420, 6], ["combustivel", 380, 13], ["combustivel", 450, 20],
  ["energia", 610, 10], ["agua", 95, 10], ["telefone", 180, 12], ["contador", 650, 10], ["manut_veiculos", 890, 14],
  ["ferramentas", 260, 16], ["tarifas", 48, 18], ["outras_despesas", 75, 9, "lanche da equipe"], ["outras_despesas", 320, 11, "conserto do portão"],
  ["compra_material", 18500, 7, "Compra de madeira (exemplo)"],
];

function gerar(hoje = hojeSP()) {
  const atual = hoje.slice(0, 7), anterior = mesAnterior(atual);
  const r = sorteador(20261224);
  const inteiro = (a, b) => a + Math.floor(r() * (b - a + 1));
  const itensCatalogo = montarCatalogo(lerCustos(), {}).itens;

  // 1. Contagem no 1º dia do mês passado (vira o ponto de partida do estoque)
  const itensContagem = [];
  for (const [madeira, secoes] of Object.entries(CONTAGEM)) {
    for (const [esp, larg] of secoes) {
      for (const comp of COMPRIMENTOS) if (r() < 0.55) itensContagem.push({ madeira, produto: "Contagem de exemplo", esp, larg, comp, pecas: inteiro(6, esp >= 5 ? 40 : 90) });
    }
  }
  const agora = new Date().toISOString();
  const registros = [
    { id: `${PREFIXO}contagem`, tipo: "contagem", data: dia(anterior, 1), obs: "Contagem de exemplo", itens: itensContagem, madeiras: Object.keys(CONTAGEM), por: "exemplo", criadoEm: agora, exemplo: true },
    { id: `${PREFIXO}entrada1`, tipo: "entrada", data: dia(anterior, 18), fornecedor: "Serraria (exemplo)", obs: "", por: "exemplo", criadoEm: agora, exemplo: true,
      itens: [{ madeira: "Cambará", produto: "", esp: 5, larg: 10, comp: 3, pecas: 120 }, { madeira: "Cambará", produto: "", esp: 2.5, larg: 30, comp: 4, pecas: 60 }] },
    { id: `${PREFIXO}entrada2`, tipo: "entrada", data: dia(atual, Math.min(4, Number(hoje.slice(8)))), fornecedor: "Madeireira parceira (exemplo)", obs: "", por: "exemplo", criadoEm: agora, exemplo: true,
      itens: [{ madeira: "Itaúba", produto: "", esp: 5, larg: 15, comp: 3.5, pecas: 40 }, { madeira: "Cedro", produto: "", esp: 2.5, larg: 10, comp: 3, pecas: 80 }] },
  ];

  // Clientes de exemplo (para o fiado e o recebimento)
  const clientes = [
    { id: `${PREFIXO}C1`, nome: "Zé da Obra (exemplo)", telefone: "", obs: "", obsFiado: "", contaCorrente: false, prazoDias: null, alertaLimite: null, alertaDias: null, inativo: false, criadoEm: agora, atualizadoEm: agora, versao: 1, editadoPor: "exemplo" },
    { id: `${PREFIXO}C2`, nome: "Construtora Silva (exemplo)", telefone: "", obs: "", obsFiado: "", contaCorrente: true, prazoDias: null, alertaLimite: null, alertaDias: null, inativo: false, criadoEm: agora, atualizadoEm: agora, versao: 1, editadoPor: "exemplo" },
  ];

  // 2. Vendas: mês passado inteiro e o atual até ontem; hoje tem um dia cheio (todas as formas) logo abaixo
  const lancamentos = [];
  let n = 0;
  const itensSorteados = () => {
    const nItens = inteiro(1, 3), itens = [];
    for (let i = 0; i < nItens; i++) {
      const [itemId, min, max, porMetro] = ITENS_VENDA[inteiro(0, ITENS_VENDA.length - 1)];
      const q = inteiro(min, max);
      const comp = porMetro ? COMPRIMENTOS[inteiro(1, 5)] : null;
      const cat = itensCatalogo.get(itemId);
      const cobrada = porMetro ? q * comp : q;
      const valor = Math.round((cat?.custo || 10) * cobrada * 1.65 * 100) / 100;
      itens.push({ itemId, acabamento: /^(EUCALIPTO_ROLICO|MADEIRITE|DECK)/.test(itemId) ? "UNICO" : "BRUTO", quantidade: q, ...(comp ? { comprimento: comp } : {}), vendaTotal: valor });
    }
    return { itens, total: Math.round(itens.reduce((s, i) => s + i.vendaTotal, 0) * 100) / 100 };
  };
  const venda = (data, pagamentosDe, extra = {}) => {
    const { itens, total } = itensSorteados();
    lancamentos.push({ id: `${PREFIXO}V${++n}`, v: 2, conta: "venda_produtos", value: total, competencia: data, description: "Venda de exemplo", pagamentos: pagamentosDe(total), itens, ...extra });
    return total;
  };
  const umaForma = (forma) => (total) => [{ forma, valor: total }];
  for (const mes of [anterior, atual]) {
    const ultimo = mes === atual ? Number(hoje.slice(8)) : diasDoMes(mes);
    for (let d = 1; d <= ultimo; d++) {
      if (dia(mes, d) === hoje || r() < 0.3) continue; // nem todo dia tem venda; hoje vem abaixo
      venda(dia(mes, d), umaForma(FORMAS[inteiro(0, FORMAS.length - 1)]));
    }
    // uma venda sem itens por mês (aparece no aviso "fora do m³")
    lancamentos.push({ id: `${PREFIXO}V${++n}`, v: 2, conta: "venda_produtos", value: 150, competencia: dia(mes, Math.min(14, ultimo)), description: "Venda de exemplo sem itens", pagamentos: [{ forma: "dinheiro", valor: 150 }] });
    // 3. Despesas do mês
    DESPESAS.forEach(([conta, valor, d, description], i) => {
      if (d > ultimo) return;
      const v = Math.round(valor * (0.9 + r() * 0.2) * 100) / 100;
      lancamentos.push({ id: `${PREFIXO}D${mes}-${i}`, v: 2, conta, value: v, competencia: dia(mes, d), pagoCom: i % 2 ? "bradesco" : "gaveta", description: description || `${conta} (exemplo)` });
    });
  }
  // 4. Fiado da construtora no mês passado (conta corrente), pago em parte hoje
  const fiadoAntes = venda(dia(anterior, 20), (t) => [{ forma: "fiado", valor: t, fiado: { contaCorrente: true } }], { clienteId: clientes[1].id, cliente: clientes[1].nome });

  // 5. Hoje, um dia cheio: uma venda em cada forma, uma com duas formas, cheque, fiado, despesas e recebimento de fiado
  for (const forma of ["dinheiro", "pix_bradesco", "pix_picpay", "debito", "credito", "dinheiro"]) venda(hoje, umaForma(forma));
  venda(hoje, (t) => { const parte = Math.round(t * 0.4 * 100) / 100; return [{ forma: "dinheiro", valor: parte }, { forma: "pix_bradesco", valor: Math.round((t - parte) * 100) / 100 }]; });
  venda(hoje, (t) => [{ forma: "cheque", valor: t, cheque: { numero: "000123", emissor: "Construtora Silva (exemplo)", banco: "Bradesco", compensacao: somarDias(hoje, 15) } }]);
  venda(hoje, (t) => [{ forma: "fiado", valor: t, fiado: { vencimento: somarDias(hoje, 30) } }], { clienteId: clientes[0].id, cliente: clientes[0].nome });
  [["combustivel", 180, "gaveta", "Diesel do caminhão (exemplo)"], ["outras_despesas", 42, "gaveta", "lanche da equipe"], ["manut_maquinas", 260, "bradesco", "Afiação da serra (exemplo)"], ["frete_entrega", 150, "gaveta", "Frete terceirizado (exemplo)"]]
    .forEach(([conta, value, pagoCom, description], i) => lancamentos.push({ id: `${PREFIXO}H${i}`, v: 2, conta, value, competencia: hoje, pagoCom, description }));
  const recebido = Math.round(fiadoAntes * 0.5 * 100) / 100;
  lancamentos.push({ id: `${PREFIXO}R1`, v: 2, conta: "recebimento", value: recebido, competencia: hoje, description: "Recebimento de fiado (exemplo)", clienteId: clientes[1].id, cliente: clientes[1].nome, pagamentos: [{ forma: "pix_bradesco", valor: recebido }] });

  return { registros, lancamentos, clientes };
}

/** Só fora da produção (ensaio e testes). */
function conferirAmbiente(k) {
  if (k.ambiente === "production") throw erro(403, "Dados de exemplo só existem no ensaio (nunca no sistema de verdade).");
}

export async function criarExemplos(kv, k) {
  conferirAmbiente(k);
  await apagarExemplos(kv, k);
  const { registros, lancamentos, clientes } = gerar();
  await kv.hset(k.clientes, Object.fromEntries(clientes.map((c) => [c.id, c])));
  // recebimento por último (depois das vendas fiado que ele abate)
  const ordem = [...lancamentos.filter((l) => l.conta !== "recebimento"), ...lancamentos.filter((l) => l.conta === "recebimento")];
  for (let i = 0; i < ordem.length; i += 40) await salvarLancamentos(kv, k, ordem.slice(i, i + 40));
  // Hora de cada lançamento ao longo do expediente (8h às 17h30), como num dia real; o servidor marcou a hora do clique
  const todos = (await kv.hgetall(k.lancamentos)) || {};
  const gravados = ordem.map((l) => todos[l.id]);
  const porDia = {};
  const novos = {};
  ordem.forEach((l, i) => {
    const g = desembrulhar(gravados[i]);
    if (!g) return;
    const nDia = (porDia[l.competencia] = (porDia[l.competencia] || 0) + 1);
    const minutos = 8 * 60 + ((nDia * 47 + i * 13) % (9.5 * 60));
    const hora = `${String(Math.floor(minutos / 60)).padStart(2, "0")}:${String(minutos % 60).padStart(2, "0")}`;
    novos[l.id] = { ...g, criadoEm: new Date(`${l.competencia}T${hora}:00-03:00`).toISOString() };
  });
  if (Object.keys(novos).length) await kv.hset(k.lancamentos, novos);
  await kv.hset(k.estoque, Object.fromEntries(registros.map((reg) => [reg.id, reg])));
  return { lancamentos: lancamentos.length, vendas: lancamentos.filter((l) => l.conta === "venda_produtos").length, registros: registros.length };
}

export async function apagarExemplos(kv, k) {
  conferirAmbiente(k);
  let apagados = 0;
  for (const chave of [k.lancamentos, k.estoque, k.clientes]) {
    const ids = Object.keys((await kv.hgetall(chave)) || {}).filter((id) => id.startsWith(PREFIXO));
    for (let i = 0; i < ids.length; i += 100) { const parte = ids.slice(i, i + 100); if (parte.length) { await kv.hdel(chave, ...parte); apagados += parte.length; } }
  }
  return { apagados };
}

/** Quantos dados de exemplo existem agora (para a tela mostrar o botão certo). */
export async function contarExemplos(kv, k) {
  if (k.ambiente === "production") return { permitido: false, quantidade: 0 };
  const ids = Object.keys((await kv.hgetall(k.lancamentos)) || {}).filter((id) => id.startsWith(PREFIXO));
  return { permitido: true, quantidade: ids.length };
}

export { gerar as gerarExemplos };
