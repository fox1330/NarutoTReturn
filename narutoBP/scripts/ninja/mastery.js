import * as mc from "@minecraft/server"
import { JUTSUS } from "./config.js"
import { onHit, onJutsu } from "./jutsuEvents.js"
import { tune } from "./loadBalance.js"
import { elementOf } from "./playerData.js"
import { isEnemy } from "./points.js"
import { msg, t } from "./text.js"

// Maestria do elemento (0 a 100%) e os jutsus que o jogador já aprendeu.
// A maestria sobe usando jutsus, e mais quando eles acertam inimigos. Ela libera o próximo jutsu; os pontos o compram (learn.js).
const MASTERY = { gain: 0.5, otherGain: 0.25, inAir: 50, otherDamage: 70 } // inAir: quanto do ganho, em %, vem só de usar, sem acertar ninguém
tune(["mastery"], {
    percent_per_jutsu_that_hits: [MASTERY, "gain", { max: 100 }],
    percent_per_jutsu_that_hits_other_elements: [MASTERY, "otherGain", { max: 100 }],
    percent_of_gain_without_hitting: [MASTERY, "inAir", { max: 100 }],
    other_elements_starting_damage_percent: [MASTERY, "otherDamage", { max: 100 }],
})

// Os nomes dos elementos no balance.js
const GROUPS = { katon: "fogo", fuuton: "vento", doton: "terra", suiton: "agua", raiton: "raio", mokuton: "madeira" }
export const jutsusOf = element => JUTSUS.filter(jutsu => jutsu.element === element)

// Um jutsu novo em config.js entra sozinho nestas listas: custa 500, pede 100% e só sai no sorteio se o balance.js disser
const PRICES = {
    fireball_item: 100, hosenka_item: 200, goukamekkyaku_item: 800,
    jutsu_daitoppa: 100, jutsu_kamaitachi: 250, jutsu_shinku: 600,
    jutsu_doryuheki: 100, jutsu_doryuso: 150, jutsu_yominuma: 250, jutsu_doryudan: 350,
    jutsu_doryodango: 450, jutsu_zanshu: 500, jutsu_domu: 650, jutsu_sando: 1200,
    jutsu_teppodama: 150, jutsu_suiro: 300, jutsu_suijinheki: 450, dragao_agua_item: 800,
    raiton_garra: 150, raiton_mare: 300, raiton_lanca: 450, raiton_serpente: 1000,
    mokuton_estaca: 200, mokuton_domo: 400, mokuton_floresta: 700, mokuton_dragao: 1200,
}
// Quanta maestria pede ter 1, 2, 3... jutsus do elemento: o primeiro vem de graça
const NEEDED = {
    fogo: [0, 15, 50], vento: [0, 15, 50], agua: [0, 10, 30, 60], raio: [0, 10, 30, 60], madeira: [0, 10, 30, 60],
    terra: [0, 5, 15, 25, 40, 55, 70, 90],
}
const CHANCES = {} // id do jutsu -> peso no sorteio. 0 no código: no balance.js, basta pôr ou tirar a linha
for (const [name, element] of Object.entries(GROUPS)) {
    const own = jutsusOf(element), needed = NEEDED[element]
    for (const { id } of own) {
        PRICES[id] ??= 500
        CHANCES[id] = 0
    }
    while (needed.length < own.length) needed.push(100)
    const each = (obj, options) => Object.fromEntries(own.map(jutsu => [jutsu.name, [obj, jutsu.id, options]]))
    tune(["scroll_jutsus", name], each(CHANCES, { max: 1000 }))
    tune(["jutsu_prices", name], each(PRICES, { max: 1000000, integer: true }))
    tune(["mastery_needed", name], Object.fromEntries(own.slice(1).map((_, i) => [`jutsu_${i + 2}`, [needed, i + 1, { max: 100 }]])))
}
export const priceOf = jutsu => PRICES[jutsu.id]

/** Um jutsu da lista scroll_jutsus do elemento. Com a lista vazia, o primeiro dele */
export function drawJutsu(element) {
    const own = jutsusOf(element)
    let left = Math.random() * own.reduce((sum, { id }) => sum + CHANCES[id], 0)
    return own.find(({ id }) => CHANCES[id] > 0 && (left -= CHANCES[id]) < 0) ?? own[0]
}

//-----------------APRENDIDOS------------------------//
const LEARNED = "fox:jutsus_aprendidos"
const learnedIds = player => (player.getDynamicProperty(LEARNED) ?? "").split(",").filter(Boolean)
export const knows = (player, jutsu) => learnedIds(player).includes(jutsu.id)
export const markLearned = (player, jutsus) =>
    player.setDynamicProperty(LEARNED, [...new Set([...learnedIds(player), ...jutsus.map(({ id }) => id)])].join(","))

/** Tem algum jutsu do elemento */
export const isAwakened = (player, element) => jutsusOf(element).some(jutsu => knows(player, jutsu))
const isOwn = (player, element) => element === elementOf(player)?.id
/** O próximo que dá para aprender: o primeiro que falta, na ordem de config.js. undefined = já tem todos */
export const nextJutsu = (player, element) => jutsusOf(element).find(jutsu => !knows(player, jutsu))
/** A maestria que este jutsu, ainda não aprendido, vai pedir quando chegar a vez dele */
export function masteryNeeded(player, jutsu) {
    const own = jutsusOf(jutsu.element), missing = own.filter(other => !knows(player, other))
    return NEEDED[jutsu.element][own.length - missing.length + missing.indexOf(jutsu)]
}

//-----------------MAESTRIA------------------------//
const key = element => `fox:maestria_${element}`
export const masteryOf = (player, element) => Number(player.getDynamicProperty(key(element)) ?? 0)
export const setMastery = (player, element, percent) =>
    player.setDynamicProperty(key(element), Math.min(100, Math.max(0, Math.round(percent * 1000) / 1000)) || undefined)

/** Quanto o dano do jutsu é multiplicado: os de outros elementos começam fracos e chegam ao normal com 100% de maestria. O copiado sai inteiro */
export function natureBonus(player, jutsu) {
    if (!jutsu || !(jutsu.element in NEEDED) || isOwn(player, jutsu.element) || !knows(player, jutsu)) return 1
    return (MASTERY.otherDamage + (100 - MASTERY.otherDamage) * masteryOf(player, jutsu.element) / 100) / 100
}

/** Esquece tudo: quem renasce começa de novo */
export function forgetJutsus(player) {
    player.setDynamicProperty(LEARNED, undefined)
    for (const element of Object.values(GROUPS)) setMastery(player, element, 0)
}
/** Esquece um elemento só: quem troca de natureza não fica com a antiga */
export function forgetElement(player, element) {
    player.setDynamicProperty(LEARNED, learnedIds(player).filter(id => !jutsusOf(element).some(jutsu => jutsu.id === id)).join(","))
    setMastery(player, element, 0)
}

// Usar já dá uma parte; o primeiro acerto dá o resto. Os outros acertos do mesmo uso não contam: senão os jutsus de muitos acertos fracos subiriam muito mais rápido
const armed = new Map() // id do jogador -> Set dos jutsus usados que ainda não acertaram ninguém
onJutsu((player, item, phase) => {
    if (phase !== "start") return
    if (!armed.has(player.id)) armed.set(player.id, new Set())
    armed.get(player.id).add(item)
    gain(player, item, MASTERY.inAir)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => armed.delete(playerId))

onHit((player, target, item) => {
    const own = armed.get(player.id)
    if (!own?.has(item) || !isEnemy(target)) return
    own.delete(item)
    gain(player, item, 100 - MASTERY.inAir)
})

// share: que parte do ganho de um uso, em %
function gain(player, item, share) {
    const jutsu = JUTSUS.find(({ id }) => id === item)
    // o copiado pelo sharingan não ensina nada
    if (!jutsu || !(jutsu.element in NEEDED) || !knows(player, jutsu)) return
    const before = masteryOf(player, jutsu.element)
    setMastery(player, jutsu.element, before + (isOwn(player, jutsu.element) ? MASTERY.gain : MASTERY.otherGain) * share / 100)
    const next = nextJutsu(player, jutsu.element), needed = next && masteryNeeded(player, next)
    if (!next || before >= needed || masteryOf(player, jutsu.element) < needed) return
    player.sendMessage(msg("§b", t("jutsu_released", next.name)))
    player.playSound("random.levelup", { pitch: 1.3 })
}
