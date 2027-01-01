import * as mc from "@minecraft/server"
import { KURAMA_MODE } from "./config.js"
import { isUnseen } from "./intangible.js"
import { tune } from "./loadBalance.js"
import { glow } from "./perception.js"

// Sentir emoções negativas: no modo Kurama, quem quer o mal dele aparece com uma nuvem vermelha no peito, mesmo atrás de paredes.
// Só ele vê. São hostis os monstros e as bijuus, qualquer bicho com ele na mira, e o jogador que feriu alguém há pouco tempo.
const SENSE = { range: 32, most: 16, memory: 30, every: 6 }
tune(["jutsus", "Kurama Mode", "Negative Emotions Sensing"], {
    range: [SENSE, "range", { max: 64 }], max_enemies_shown: [SENSE, "most", { min: 1, max: 60, integer: true }],
    player_stays_hostile_seconds: [SENSE, "memory", { max: 3600 }],
})

const attackers = new Map() // id do jogador -> tick em que feriu alguém por último
mc.world.afterEvents.entityHurt.subscribe(({ damageSource, hurtEntity }) => {
    const damagingEntity = damageSource?.damagingEntity
    if (damagingEntity instanceof mc.Player && hurtEntity instanceof mc.Player && damagingEntity.id !== hurtEntity.id) attackers.set(damagingEntity.id, mc.system.currentTick)
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => attackers.delete(playerId))

const HOSTILE = ["monster", "bijuus"]
function wishesHarm(target, player) {
    if (target.id === player.id || isUnseen(target) || !target.hasComponent("minecraft:health")) return false
    if (target instanceof mc.Player) return mc.system.currentTick - (attackers.get(target.id) ?? -Infinity) < SENSE.memory * 20
    return HOSTILE.some(family => target.matches({ families: [family] })) || target.target?.id === player.id
}

mc.system.runInterval(() => {
    if (!SENSE.range) return
    for (const player of mc.world.getAllPlayers()) {
        if (player.getProperty("fox:modes") !== KURAMA_MODE) continue
        const near = player.dimension.getEntities({ location: player.location, maxDistance: SENSE.range, closest: 80 })
        let shown = 0
        for (const target of near) {
            if (shown >= SENSE.most) break
            try {
                if (!wishesHarm(target, player)) continue
                glow(player, target, "fox:dk_odio")
                shown++
            } catch { } // pode sumir ou estar em chunk não carregado
        }
    }
}, SENSE.every)
