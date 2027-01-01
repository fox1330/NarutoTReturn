import { FORMS, JUTSUS, FORM_JUTSUS } from "./config.js"
import { copiedJutsu } from "./copied.js"
import { isJinchuuriki } from "./jinchuuriki.js"
import { knows } from "./mastery.js"
import { hasRinnegan, mangekyouOf, tomoeOf } from "./playerData.js"
import { inShukaku } from "./shukakuBody.js"

// Quem pode usar cada jutsu, e quais vão para a hotbar.
export const PLACES = 8 // jutsus por inventário: o slot 9 é do pergaminho
export const CAPACITY = PLACES * 2 // dois inventários de jutsus
const PAGE = "fox:hotbar_pagina" // qual dos dois está na hotbar: 1 é o segundo; sem valor, o primeiro
export const pageOf = player => player.getDynamicProperty(PAGE) === 1 ? 1 : 0
export const setPage = (player, page) => player.setDynamicProperty(PAGE, page || undefined)

const BY_ID = new Map(JUTSUS.map(jutsu => [jutsu.id, jutsu]))
export const isJutsu = typeId => {
    const id = typeId.replace("fox:", "")
    return BY_ID.has(id) || FORM_JUTSUS.some(jutsu => jutsu.id === id)
}

//-----------------ESCOLHA------------------------//
// Os que não dependem de aprender, e sim de uma condição do jogador
const SPECIAL = { rinnegan: hasRinnegan, areia: isJinchuuriki }
export const available = (player, jutsu) => SPECIAL[jutsu.element]?.(player) ?? knows(player, jutsu)

// Sem escolha feita, valem todos os que o jogador pode usar, com os do rinnegan e os de areia primeiro
function chosenIds(player) {
    const saved = player.getDynamicProperty("fox:jutsus")
    return typeof saved === "string" ? saved.split(",") : JUTSUS.filter(jutsu => available(player, jutsu)).sort((a, b) => (b.element in SPECIAL) - (a.element in SPECIAL)).slice(0, CAPACITY).map(jutsu => jutsu.id)
}
export const isChosen = (player, jutsu) => chosenIds(player).includes(jutsu.id)
const modeOf = player => String(player.getProperty("fox:modes"))
const formJutsus = (player, form = modeOf(player)) => FORM_JUTSUS.filter(({ forms }) => forms?.includes(form))
const eyeJutsus = player => FORM_JUTSUS.filter(({ eyes, tomoes }) => eyes ? eyes === mangekyouOf(player) : tomoes && (tomoeOf(player) >= tomoes || mangekyouOf(player)))
// Os 8 primeiros são o inventário 1 e o resto, o 2. Os escolhidos ficam na ordem em que foram marcados no pergaminho.
// Os da forma e os do mangekyou vêm primeiro, para nunca ficarem de fora; em formas com onlyOwnJutsus, são os únicos
export function equipped(player) {
    if (inShukaku(player)) return formJutsus(player, "smode") // com o Shukaku no controle, só os dele: o jogador está sem forma nenhuma
    const own = formJutsus(player)
    if (own.length && FORMS.find(form => form.id === modeOf(player))?.onlyOwnJutsus) return own
    const chosen = chosenIds(player).map(id => BY_ID.get(id)).filter(jutsu => jutsu && available(player, jutsu))
    const list = [...own, ...eyeJutsus(player), ...chosen], copied = copiedJutsu(player)
    // o copiado pelo sharingan entra no último lugar do inventário que está na mão
    if (copied && !list.includes(copied)) list.splice(Math.min(pageOf(player) * PLACES + PLACES - 1, list.length), 0, copied)
    return list.slice(0, CAPACITY)
}

export function toggleJutsu(player, jutsu) {
    const before = chosenIds(player), had = before.includes(jutsu.id)
    player.setDynamicProperty("fox:jutsus", (had ? before.filter(id => id !== jutsu.id) : [...before, jutsu.id]).join(","))
    return !had
}

/** O recém-aprendido já entra na hotbar, se couber. Sem escolha feita, ele entra sozinho (chosenIds) */
export function chooseNew(player, jutsu) {
    if (typeof player.getDynamicProperty("fox:jutsus") !== "string" || isChosen(player, jutsu)) return
    if (equipped(player).length < CAPACITY) toggleJutsu(player, jutsu)
}
