import * as mc from "@minecraft/server"
import { chakraLeft } from "../chakra.js"
import { aimedTarget, register, sound, spendMore } from "./elements/base.js"
import { dealDamage } from "../ninja/combat.js"
import { armVeil, VEIL } from "../ninja/crowVeil.js"
import { circleCrows, stopCircle } from "../ninja/crows.js"
import { dreamBusy, dreamReady, ILLUSION, openDream, trap } from "../ninja/dreamWorld.js"
import { mangekyouOf, tomoeOf } from "../ninja/playerData.js"
import { canBeHeld, extraPercent, heightOf, holdStill } from "../ninja/strength.js"
import { fail, msg, t } from "../ninja/text.js"

// Genjutsu: Sharingan, dos 3 tomoes e dos mangekyous.
// Toque: o próximo golpe desfaz o corpo em corvos (ninja/crowVeil.js).
// Segurado, mirando em alguém: a mente dele vai para o mundo da ilusão (ninja/dreamWorld.js). Bichos não têm para onde ir:
// ficam parados com os corvos em volta, e a ilusão os fere aos poucos.
const CAST = { hold: 20, reach: 18, chakra: 70, veilWait: 20, trapWait: 45, mobDamage: 2 }
const ITEM = "sh_genjutsu"
const IMMUNE = new Set(["fox:shukaku", "fox:kurama", "fox:susanoo_perfeito", "fox:shukaku_tanuki", "minecraft:ender_dragon", "minecraft:wither"])
const canUse = player => tomoeOf(player) >= 3 || !!mangekyouOf(player)
const tell = (player, color, key, ...args) => player.onScreenDisplay.setActionBar(msg(color, t(`genjutsu.${key}`, ...args)))

register({
    item: ITEM, cost: 30, cooldown: 20, holdable: true, noSeals: true,
    settings: {
        crow_body_ready_seconds: [VEIL, "ready", { min: 1, max: 120 }], crow_body_invisible_seconds: [VEIL, "invisible", { min: 1, max: 60 }],
        illusion_hold_seconds: [CAST, "hold", { min: 0.5, max: 10, x: 20 }], illusion_extra_chakra_cost: [CAST, "chakra"],
        illusion_cooldown_seconds: [CAST, "trapWait", { max: 3600 }], illusion_range: [CAST, "reach", { min: 3, max: 64 }],
        illusion_seconds: [ILLUSION, "seconds", { min: 3, max: 120 }], illusion_clones: [ILLUSION, "clones", { min: 1, max: 20, integer: true }],
        clone_damage: [ILLUSION, "damage", { min: 1, max: 20, integer: true }], clone_health: [ILLUSION, "health", { min: 10, max: 200, integer: true }],
        mob_damage_per_second: [CAST, "mobDamage"],
    },
    prepare: player => canUse(player) ? {} : fail("needs_three_tomoe"),
    *execute(player, _, charge) {
        openDream()
        let tick = 0
        for (; charge.holding(); tick++) {
            if (!canUse(player)) return
            if (tick % 18 === 6) player.playAnimation("animation.sharingan.copiar", { blendOutTime: 0.1 })
            if (tick === 6) player.playSound("respawn_anchor.charge", { pitch: 0.6, volume: 0.8 })
            if (tick >= CAST.hold && tick % 2 === 0) {
                const wait = catchTarget(player)
                if (wait === undefined) {
                    charge.cooldown = CAST.trapWait
                    return
                }
                if (tick % 10 === 0) tell(player, "§7", ...wait)
            }
            yield 1
        }
        if (tick < CAST.hold && armVeil(player)) return
        // não fez nada: devolve o chakra
        charge.cooldown = 1
        player.setProperty("fox:chakra", Math.min(Number(player.getProperty("fox:chakra_max")), chakraLeft(player) + this.cost))
    },
})

/** undefined se pegou alguém; senão, o aviso do que falta */
function catchTarget(player) {
    const target = aimedTarget(player, CAST.reach, 1.5, other => !haunted.has(other.id))
    if (!target) return ["no_target"]
    if (IMMUNE.has(target.typeId) || !canBeHeld(target)) return ["immune"]
    const victim = target instanceof mc.Player ? target : undefined
    if (victim) {
        if (!victim.dimension.id.startsWith("minecraft:")) return ["immune"] // no portão, no Kamui ou já na ilusão
        if (dreamBusy()) return ["busy"]
        if (!dreamReady()) return ["opening"]
    }
    const cost = Math.round(CAST.chakra * (1 + extraPercent(target) / 100)) // quanto mais forte, mais caro
    if (chakraLeft(player) < cost) return ["no_chakra", cost]
    if (victim ? !trap(player, victim) : !haunt(player, target)) return ["busy"]
    spendMore(player, cost)
    sound(player.dimension, "mob.parrot.idle", target.location, 2, 0.5)
    tell(player, "§c", "caught", victim?.name ?? "")
}

//-----------------BICHOS------------------------//
const haunted = new Map() // id -> { player, target, spot, until, crows }
function haunt(player, target) {
    const { x, y, z } = target.location
    const crows = circleCrows(target.dimension, { x, y, z }, Math.min(4, Math.max(0.6, heightOf(target) / 1.9)))
    haunted.set(target.id, { player, target, spot: { x, y, z }, until: mc.system.currentTick + ILLUSION.seconds * 20, crows })
    return true
}
mc.system.runInterval(() => {
    for (const [id, state] of haunted) {
        const { player, target, spot, until, crows } = state, left = until - mc.system.currentTick
        try {
            if (left > 0 && player.isValid() && target.isValid() && target.getComponent("minecraft:health")?.currentValue > 0) {
                holdStill(target, spot)
                if (left % 20 === 0) {
                    target.addEffect("weakness", 40, { amplifier: 255, showParticles: false }) // de olhos presos, não fere ninguém
                    if (left < ILLUSION.seconds * 20) dealDamage(player, target, CAST.mobDamage, ITEM)
                }
                continue
            }
        } catch { } // morreu ou saiu do lugar carregado
        haunted.delete(id)
        stopCircle(crows)
    }
})

// Carrega o mundo da ilusão antes da hora: quem está com a skill na mão pode usá-la a qualquer momento
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        if (canUse(player) && player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === `fox:${ITEM}`) openDream()
    }
}, 20)
