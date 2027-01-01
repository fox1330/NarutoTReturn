import * as mc from "@minecraft/server"

// Quem está intangível: nada fere nem agarra. fox:intangivel liga isso no damage_sensor do entities/jogador/player.json,
// e aqui os jutsus conferem se podem acertar. O que o jogador vê e gasta fica em jutsus/mangekyou.js.
const PROPERTY = "fox:intangivel"
const active = new Map() // id do jogador -> { player, until, since, hidden }

export const isIntangible = entity => active.has(entity.id)
/** Sumido pelo Kamui (jutsus/selfKamui.js): além de intangível, ninguém o vê */
export const isHidden = entity => !!active.get(entity.id)?.hidden
// No instante do Shunshin (jutsus/kuramaSkills.js): nada o acerta, mas ele continua à vista e pode atacar
const flickering = new Map() // id do jogador -> a espera que acaba com isso
export function flicker(player, ticks) {
    const { id } = player
    if (ticks <= 0) return
    if (flickering.has(id)) mc.system.clearRun(flickering.get(id))
    player.setProperty(PROPERTY, true)
    flickering.set(id, mc.system.runTimeout(() => {
        flickering.delete(id)
        if (player.isValid() && !active.has(id)) player.setProperty(PROPERTY, false)
    }, ticks))
}
// Desfeito em corvos (crowVeil.js): ninguém o vê, e nada o acerta. id do jogador -> { player, until }
export const veiled = new Map()
/** Ninguém o vê, pelo Kamui ou pelos corvos */
export const isUnseen = entity => isHidden(entity) || veiled.has(entity.id)
/** Nenhum jutsu o acerta nem o prende, pelo Kamui, pelos corvos ou pelo Shunshin */
export const isUntouchable = entity => isIntangible(entity) || veiled.has(entity.id) || flickering.has(entity.id)
export const intangiblePlayers = () => [...active.values()]

export function startIntangible(player, ticks, hidden = false) {
    const since = mc.system.currentTick
    active.set(player.id, { player, since, until: since + ticks, hidden })
    player.setProperty(PROPERTY, true)
}

/** false se ele já estava sólido */
export function stopIntangible(player) {
    if (!active.delete(player.id)) return false
    if (player.isValid() && !flickering.has(player.id)) player.setProperty(PROPERTY, false)
    return true
}

// A propriedade fica salva: quem saiu do mundo intangível voltaria sem levar dano
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    active.delete(player.id)
    if (player.getProperty(PROPERTY)) player.setProperty(PROPERTY, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => active.delete(playerId))
