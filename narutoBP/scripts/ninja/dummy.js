import * as mc from "@minecraft/server"
import { tune } from "./loadBalance.js"
import { lastStrike } from "./combat.js"
import { FORMS, JUTSUS, FORM_JUTSUS } from "./config.js"

// Boneco de treino (entities/boneco/boneco_treino.json): nunca morre, mostra em cima da cabeça o dano que levou e revida.
// Agachado com um graveto na mão, interagir remove o boneco.
const TYPE = "fox:boneco_treino"
const DUMMY = { damage: 4, interval: 20, reach: 3.5, anger: 200, onlyAttackers: 1, resetAfter: 100 }
tune(["training_dummy"], {
    hit_damage: [DUMMY, "damage"], // em pontos de vida: 2 = 1 coração
    seconds_between_hits: [DUMMY, "interval", { min: 0.3, max: 60, x: 20 }],
    range: [DUMMY, "reach", { min: 1, max: 32 }],
    fight_back_seconds: [DUMMY, "anger", { max: 600, x: 20 }],
    only_hits_attackers: [DUMMY, "onlyAttackers", { max: 1, integer: true }], // 0: bate em quem chegar perto
    seconds_to_reset_total: [DUMMY, "resetAfter", { min: 0.5, max: 600, x: 20 }],
})

const NAMES = { punch: "Taijutsu", rasengan: "Rasengan", clash: "Rasengan vs Chidori", susanoo_sword: "Susanoo Sword", shukaku_garra: "Shukaku Claw" }
for (const { id, name } of [...JUTSUS, ...FORM_JUTSUS]) NAMES[id] = name
const CAUSES = { fireTick: "Fire", fire: "Fire", lava: "Lava", magic: "Magic", wither: "Wither", projectile: "Projectile", lightning: "Lightning" }

const dummies = new Map() // id -> estado
const formatNumber = value => String(+value.toFixed(1))

function stateOf(entity) {
    let state = dummies.get(entity.id)
    if (!state) dummies.set(entity.id, state = { entity, home: { ...entity.location }, total: 0, hits: 0, biggest: 0, latest: undefined, start: 0, lastHitTick: -1000, free: 0, anger: new Map(), text: "" })
    return state
}

//-----------------LEGENDA------------------------//
// O nome de uma entidade é igual para todos os jogadores, então não dá para traduzir: só números e palavras curtas
function caption({ total, hits, biggest, latest, start, lastHitTick }) {
    if (!latest) return "§7Training Dummy"
    const seconds = Math.max(1, (lastHitTick - start) / 20)
    return [`§c-${formatNumber(latest.damage)}`, `§f${latest.name}`,
        `§eTotal ${formatNumber(total)} §8| §6x${hits} §8| §cMax ${formatNumber(biggest)}`,
        `§b${formatNumber(total / seconds)} / s`].join("\n")
}

function takeHit(entity, damage, damageOrigin) {
    const state = stateOf(entity), now = mc.system.currentTick, strike = lastStrike.get(entity.id)
    // o golpe comum e a força da forma, por exemplo, chegam separados no mesmo tick: contam como um acerto só
    const hitOwner = strike && now - strike.tick <= 1 ? strike : undefined
    const player = damageOrigin?.damagingEntity instanceof mc.Player ? damageOrigin.damagingEntity : hitOwner?.player
    const name = (hitOwner && NAMES[hitOwner.jutsu]) ?? (player && damageOrigin?.cause === "entityAttack" ? NAMES.punch : CAUSES[damageOrigin?.cause] ?? "Other")
    if (now - state.lastHitTick > DUMMY.resetAfter) Object.assign(state, { total: 0, hits: 0, biggest: 0, latest: undefined, start: now })
    const together = state.latest && state.lastHitTick === now
    if (together) {
        state.latest.damage += damage
        if (hitOwner) state.latest.name = name
    } else {
        state.latest = { damage, name }
        state.hits++
    }
    if (player?.isValid()) {
        if (now >= (state.anger.get(player.id) ?? 0)) state.free = Math.max(state.free, now + 8) // não devolve no mesmo instante
        state.anger.set(player.id, now + DUMMY.anger)
    }
    state.total += damage
    state.biggest = Math.max(state.biggest, state.latest.damage)
    state.lastHitTick = now
    if (now - (state.swayed ?? -10) < 5) return
    state.swayed = now
    entity.playAnimation("animation.boneco_treino.levar", { blendOutTime: 0.1, controller: "boneco_levar" })
}

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
    if (!hurtEntity.isValid() || hurtEntity.typeId !== TYPE) return
    hurtEntity.getComponent("minecraft:health")?.resetToMaxValue()
    if (damage > 0) takeHit(hurtEntity, damage, damageSource)
}, { entityTypes: [TYPE] })

//-----------------PANCADA------------------------//
const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

function targetOf({ entity, anger }) {
    const now = mc.system.currentTick, where = entity.location
    return entity.dimension.getPlayers({ location: where, maxDistance: DUMMY.reach + 3 })
        .filter(player => player.isValid() && player.getComponent("minecraft:health").currentValue > 0
            && flatDistance(player.location, where) <= DUMMY.reach && Math.abs(player.location.y - where.y) < 3
            && (!DUMMY.onlyAttackers || now < (anger.get(player.id) ?? 0)))
        .sort((a, b) => flatDistance(a.location, where) - flatDistance(b.location, where))[0]
}

function strikeBack(state, player) {
    const { entity } = state, now = mc.system.currentTick
    state.free = now + DUMMY.interval
    entity.playAnimation("animation.boneco_treino.bater", { blendOutTime: 0.1, controller: "boneco_bater" })
    mc.system.runTimeout(() => { // no meio do giro, quando o braço chega na frente
        if (!entity.isValid() || !player.isValid() || flatDistance(entity.location, player.location) > DUMMY.reach + 0.5) return
        entity.dimension.playSound("random.anvil_land", entity.location, { volume: 0.25, pitch: 1.7 })
        if (DUMMY.damage > 0) player.applyDamage(DUMMY.damage, { cause: mc.EntityDamageCause.entityAttack, damagingEntity: entity })
    }, 5)
}

function turnTo(entity, toward) {
    const { x, z } = entity.location, correct = Math.atan2(-(toward.x - x), toward.z - z) * 180 / Math.PI
    const missing = ((correct - entity.getRotation().y) % 360 + 540) % 360 - 180
    entity.setRotation({ x: 0, y: entity.getRotation().y + Math.max(-25, Math.min(25, missing)) })
}

mc.system.runInterval(() => {
    const now = mc.system.currentTick
    for (const [id, state] of dummies) {
        const { entity, home } = state
        if (!entity.isValid()) {
            dummies.delete(id)
            lastStrike.delete(id)
            continue
        }
        try {
            // os jutsus que puxam e jogam longe o tiram do lugar: ele volta quando a luta para
            if (now - state.lastHitTick > 60 && flatDistance(entity.location, home) > 0.3) entity.teleport(home)
            const target = targetOf(state)
            if (target) {
                turnTo(entity, target.location)
                if (now >= state.free) strikeBack(state, target)
            }
            const text = caption(state)
            if (text !== state.text) entity.nameTag = state.text = text
        } catch (error) {
            console.warn(`[dummy] ${error}`) // comum em chunk não carregado
        }
    }
}, 2)

// Os que já estavam no mundo, e os que acabaram de nascer
const registerDummy = entity => { if (entity.isValid() && entity.typeId === TYPE) stateOf(entity) }
mc.world.afterEvents.entitySpawn.subscribe(({ entity }) => registerDummy(entity))
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => registerDummy(entity))
mc.system.run(() => {
    for (const dimensionId of ["overworld", "nether", "the_end"]) {
        try { mc.world.getDimension(dimensionId).getEntities({ type: TYPE }).forEach(registerDummy) } catch { }
    }
})
