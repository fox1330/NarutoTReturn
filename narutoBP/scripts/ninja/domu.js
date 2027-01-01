import * as mc from "@minecraft/server"

// Domu (jutsus/elements/earthAttacks.js): a pele endurecida. Enquanto dura, dá resistência (ninja/forms.js) e força nos golpes
// (ninja/combat.js). O raio vence a terra: um jutsu de raio quebra a pele antes da hora.
export const DOMU = { ticks: 300, resistance: 2, taijutsu: 30 }
const PROPERTY = "fox:domu"
const active = new Map() // id do jogador -> { until, onBreak }

export const isHardened = player => active.has(player.id)
export const domuResistance = player => isHardened(player) ? DOMU.resistance : 0
export const domuTaijutsu = player => isHardened(player) ? DOMU.taijutsu : 0

/** onEnd(broken): chamado uma vez quando a pele volta ao normal */
export function harden(player, onEnd) {
    active.set(player.id, { player, until: mc.system.currentTick + DOMU.ticks, onEnd })
    player.setProperty(PROPERTY, true)
}
export function soften(player, broken = false) {
    const state = active.get(player.id)
    if (!state) return
    active.delete(player.id)
    if (!player.isValid()) return
    player.setProperty(PROPERTY, false)
    state.onEnd(broken)
}

mc.system.runInterval(() => {
    for (const { player, until } of active.values()) {
        if (!player.isValid()) active.delete(player.id)
        else if (mc.system.currentTick >= until || player.getComponent("minecraft:health").currentValue <= 0) soften(player)
    }
}, 5)
// a propriedade fica salva: quem saiu do mundo endurecido voltaria com a pele escura
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (!active.has(player.id) && player.getProperty(PROPERTY)) player.setProperty(PROPERTY, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => active.delete(playerId))
