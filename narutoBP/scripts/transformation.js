import * as mc from "@minecraft/server"
import { FORMS } from "./ninja/config.js"
import { applyHealth, healthProportion } from "./ninja/playerData.js"

// Sequência de transformação do kc_cloak4: carga -> clímax (feixe + onda de choque) -> dissipação

//-----------------CONFIGURAÇÃO------------------------//
// charge: ticks da animação (20 = 1s), usado para os efeitos crescerem até o clímax
// color: 0 a 1 | tamanho: escala dos efeitos | tremor: 0 a 4 | empurrao: força da onda
const KC_CLOAK4 = { charge: 148, color: { red: 0.9, green: 0.06, blue: 0.04 }, sizeOf: 2.2, shaking: 1.8, knockback: 4 }
const BEAM_DURATION = 50
const CHARGE_LIMIT = 220 // desiste se a animação nunca terminar

const activeStates = new Map() // id do jogador -> id do intervalo

export const isTransforming = (player) => activeStates.has(player.id)

//-----------------AUXILIARES------------------------//
function command(player, text) {
    try { player.runCommand(text) } catch { }
}

function effect(player, name, cfg, scale = 1, height = 0) {
    const vars = new mc.MolangVariableMap()
    vars.setColorRGB("variable.cor", cfg.color)
    vars.setFloat("variable.tam", cfg.sizeOf * scale)
    const { x, y, z } = player.location
    // falha se o chunk não estiver carregado; é só visual, então ignora
    try { player.dimension.spawnParticle(name, { x, y: y + height, z }, vars) } catch { }
}

function sound(player, name, volume, pitch) {
    try { player.dimension.playSound(name, player.location, { volume, pitch }) } catch { }
}

function shakeCamera(player, intensity, seconds) {
    const strength = Math.min(4, intensity).toFixed(2)
    command(player, `camerashake add @a[r=24] ${strength} ${seconds} positional`)
}

function shove(player, cfg) {
    const center = player.location
    const targets = player.dimension.getEntities({ location: center, maxDistance: 5 + cfg.sizeOf * 3 })
    for (const target of targets) {
        if (target.id === player.id) continue
        const dx = target.location.x - center.x
        const dz = target.location.z - center.z
        const dist = Math.hypot(dx, dz) || 1
        try { target.applyKnockback(dx / dist, dz / dist, cfg.knockback, 0.5) } catch { }
    }
}

//-----------------FASES------------------------//
function chargeEffects(player, cfg, tick) {
    const p = Math.min(1, tick / cfg.charge) // 0 -> 1: tudo cresce até o clímax

    if (tick % 4 === 0) effect(player, "fox:fx_aura", cfg, 0.5 + p * 0.5)
    if (tick % 8 === 0) effect(player, "fox:fx_vento", cfg, 0.4 + p * 0.5, 0.3)
    if (tick % 10 === 0) {
        effect(player, "fox:fx_pedras", cfg, 0.6 + p * 0.4)
        effect(player, "fox:vortex", cfg, 1, 1)
        shakeCamera(player, cfg.shaking * (0.15 + p * 0.45), 0.6)
    }
    if (tick % 20 === 0) {
        effect(player, "fox:fx_onda", cfg, 0.3 + p * 0.3, 0.1)
        sound(player, "mob.warden.heartbeat", 1, 0.8 + p * 0.6)
    }
}

function climax(player, cfg) {
    effect(player, "fox:fx_clarao", cfg, 1, 1)
    effect(player, "fox:fx_feixe", cfg)
    effect(player, "fox:fx_feixe_nucleo", cfg)
    effect(player, "fox:fx_poeira", cfg, 1, 0.2)
    shakeCamera(player, cfg.shaking * 1.6, 1.5)
    const { red, green, blue } = cfg.color
    const color = [red, green, blue].map(c => Math.round(c * 255)).join(" ")
    command(player, `camera @s fade time 0.05 0.1 0.6 color ${color}`)
    sound(player, "random.explode", 2, 0.6)
    sound(player, "mob.warden.sonic_boom", 2, 0.8)
    sound(player, "ambient.weather.thunder", 2, 0.9)
    shove(player, cfg)
}

function beamEffects(player, cfg, tick) {
    const p = 1 - tick / BEAM_DURATION // 1 -> 0: vai se dissipando
    if (tick === 0 || tick === 6 || tick === 12) effect(player, "fox:fx_onda", cfg, 1, 0.1 + tick * 0.05)
    if (tick % 4 === 0) {
        effect(player, "fox:fx_vento", cfg, 0.5 + p * 0.7, 0.5)
        effect(player, "fox:fx_aura", cfg, 0.5 + p * 0.7)
    }
    if (tick === 25) shakeCamera(player, cfg.shaking * 0.5, 1)
}

//-----------------CONTROLE------------------------//
export function cancelTransformation(player) {
    const interval = activeStates.get(player.id)
    if (interval === undefined) return
    mc.system.clearRun(interval)
    activeStates.delete(player.id)
    command(player, "inputpermission set @s movement enabled")
}

export function transformKcCloak4(player) {
    if (isTransforming(player) || player.getProperty("fox:modes") === "kc_cloak4") return
    const cfg = KC_CLOAK4
    const id = player.id
    let tick = 0
    let beamStart = -1
    const proportion = healthProportion(player)

    // "pm4" dispara a animação, que trava o jogador e troca para kc_cloak4 no final
    player.setProperty("fox:modes", "pm4")
    player.triggerEvent("fox:kc_cloak3_stats")
    sound(player, "mob.warden.sonic_charge", 1.5, 0.7)

    const interval = mc.system.runInterval(() => {
        if (!player.isValid()) {
            mc.system.clearRun(interval)
            activeStates.delete(id)
            return
        }

        if (beamStart < 0) {
            if (player.getProperty("fox:modes") !== "kc_cloak4") {
                if (tick > CHARGE_LIMIT) return cancelTransformation(player)
                chargeEffects(player, cfg, tick++)
                return
            }
            climax(player, cfg)
            beamStart = tick
        }

        const elapsed = tick++ - beamStart
        if (elapsed === 3) applyHealth(player, false, proportion) // a mesma parte da vida que tinha ao começar
        if (elapsed >= BEAM_DURATION) {
            mc.system.clearRun(interval)
            activeStates.delete(id)
            return
        }
        beamEffects(player, cfg, elapsed)
    })
    activeStates.set(id, interval)
}

// Morrer ou sair no meio da transformação não pode deixar o jogador travado
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity.isValid()) cancelTransformation(deadEntity)
}, { entityTypes: ["minecraft:player"] })

mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    command(player, "inputpermission set @s movement enabled")
    if (player.getProperty("fox:modes") === "pm4") {
        player.triggerEvent("fox:normal")
        player.setProperty("fox:modes", "none")
    }
})
