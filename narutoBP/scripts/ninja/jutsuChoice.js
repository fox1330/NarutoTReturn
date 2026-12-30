import { FORMS, JUTSUS, FORM_JUTSUS } from "./config.js"
import { elementOf, hasRinnegan, mangekyouOf } from "./playerData.js"

// Quem pode usar cada jutsu, e quais vão para a hotbar.
const BY_ID = new Map(JUTSUS.map(jutsu => [jutsu.id, jutsu]))
export const isJutsu = typeId => {
    const id = typeId.replace("fox:", "")
    return BY_ID.has(id) || FORM_JUTSUS.some(jutsu => jutsu.id === id)
}

//-----------------ESCOLHA------------------------//
export const available = (player, jutsu) => jutsu.element === "rinnegan" ? hasRinnegan(player) : jutsu.element === elementOf(player)?.id

// Sem escolha feita, valem os do rinnegan: aparecem assim que ele despertar
function chosenIds(player) {
    const saved = player.getDynamicProperty("fox:jutsus")
    return typeof saved === "string" ? saved.split(",") : JUTSUS.filter(jutsu => jutsu.element === "rinnegan").map(jutsu => jutsu.id)
}
export const isChosen = (player, jutsu) => chosenIds(player).includes(jutsu.id)
const modeOf = player => String(player.getProperty("fox:modes"))
const formJutsus = player => FORM_JUTSUS.filter(({ forms }) => forms?.includes(modeOf(player)))
const eyeJutsus = player => FORM_JUTSUS.filter(({ eyes }) => eyes && eyes === mangekyouOf(player))
// Os da forma e os do mangekyou vêm primeiro, para nunca ficarem de fora; em formas com onlyOwnJutsus, são os únicos
export function equipped(player) {
    const own = formJutsus(player)
    if (own.length && FORMS.find(form => form.id === modeOf(player))?.onlyOwnJutsus) return own
    return [...own, ...eyeJutsus(player), ...JUTSUS.filter(jutsu => available(player, jutsu) && isChosen(player, jutsu))]
}

export function toggleJutsu(player, jutsu) {
    const before = chosenIds(player), had = before.includes(jutsu.id)
    player.setDynamicProperty("fox:jutsus", (had ? before.filter(id => id !== jutsu.id) : [...before, jutsu.id]).join(","))
    return !had
}
