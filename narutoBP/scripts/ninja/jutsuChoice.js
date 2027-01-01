import { FORMS, JUTSUS, FORM_JUTSUS } from "./config.js"
import { copiedJutsu } from "./copied.js"
import { isJinchuuriki } from "./jinchuuriki.js"
import { elementOf, hasRinnegan, mangekyouOf, tomoeOf } from "./playerData.js"

// Quem pode usar cada jutsu, e quais vão para a hotbar.
const BY_ID = new Map(JUTSUS.map(jutsu => [jutsu.id, jutsu]))
export const isJutsu = typeId => {
    const id = typeId.replace("fox:", "")
    return BY_ID.has(id) || FORM_JUTSUS.some(jutsu => jutsu.id === id)
}

//-----------------ESCOLHA------------------------//
// Os que não dependem do elemento da roleta, e sim de uma condição do jogador
const SPECIAL = { rinnegan: hasRinnegan, areia: isJinchuuriki }
export const available = (player, jutsu) => SPECIAL[jutsu.element]?.(player) ?? jutsu.element === elementOf(player)?.id

// Sem escolha feita, valem os do rinnegan e os de areia: aparecem assim que o jogador puder usá-los
function chosenIds(player) {
    const saved = player.getDynamicProperty("fox:jutsus")
    return typeof saved === "string" ? saved.split(",") : JUTSUS.filter(jutsu => jutsu.element in SPECIAL && available(player, jutsu)).slice(0, 8).map(jutsu => jutsu.id)
}
export const isChosen = (player, jutsu) => chosenIds(player).includes(jutsu.id)
const modeOf = player => String(player.getProperty("fox:modes"))
const formJutsus = player => FORM_JUTSUS.filter(({ forms }) => forms?.includes(modeOf(player)))
const eyeJutsus = player => FORM_JUTSUS.filter(({ eyes, tomoes }) => eyes ? eyes === mangekyouOf(player) : tomoes && (tomoeOf(player) >= tomoes || mangekyouOf(player)))
// Os da forma e os do mangekyou vêm primeiro, para nunca ficarem de fora; em formas com onlyOwnJutsus, são os únicos
export function equipped(player) {
    const own = formJutsus(player)
    if (own.length && FORMS.find(form => form.id === modeOf(player))?.onlyOwnJutsus) return own
    const list = [...own, ...eyeJutsus(player), ...JUTSUS.filter(jutsu => available(player, jutsu) && isChosen(player, jutsu))], copied = copiedJutsu(player)
    return copied && !list.includes(copied) ? [...list.slice(0, 7), copied] : list // o copiado pelo sharingan entra no último lugar
}

export function toggleJutsu(player, jutsu) {
    const before = chosenIds(player), had = before.includes(jutsu.id)
    player.setDynamicProperty("fox:jutsus", (had ? before.filter(id => id !== jutsu.id) : [...before, jutsu.id]).join(","))
    return !had
}
