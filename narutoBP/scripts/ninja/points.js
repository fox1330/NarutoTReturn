import * as mc from "@minecraft/server"
import { POINT_COST } from "./config.js"
import { tune } from "./loadBalance.js"
import { msg, t } from "./text.js"

// Pontos ninja: vêm só de derrotar inimigos e pagam os atributos (attributes.js) e os jutsus (learn.js). Morrer não tira.
// Inimigo comum: uma parte da vida máxima dele, para quem deu o último golpe.
// Chefe: um valor próprio (BOSSES), inteiro para cada um que o feriu. Selar vale o mesmo que matar (rewardSealing).
const POINTS = { perHealth: 0.5 }
const BOSSES = { "minecraft:wither": 1000, "minecraft:ender_dragon": 1000, "fox:shukaku": 2000, "fox:kurama": 3000 }
// Matar muitos do mesmo tipo em pouco tempo rende cada vez menos. Os chefes não entram nisso
const REPEAT = { free: 20, window: 6000, drop: 10, least: 10 }
tune(["points"], {
    points_per_max_health: [POINTS, "perHealth", { max: 1000 }],
    wither: [BOSSES, "minecraft:wither", { max: 1000000, integer: true }],
    ender_dragon: [BOSSES, "minecraft:ender_dragon", { max: 1000000, integer: true }],
    shukaku: [BOSSES, "fox:shukaku", { max: 1000000, integer: true }],
    kurama: [BOSSES, "fox:kurama", { max: 1000000, integer: true }],
    last_attribute_level_cost: [POINT_COST, "last", { min: 1, max: 1000000, integer: true }],
    same_enemy_kills_at_full_value: [REPEAT, "free", { max: 10000, integer: true }],
    same_enemy_window_seconds: [REPEAT, "window", { max: 3600, x: 20 }],
    same_enemy_drop_percent_per_kill: [REPEAT, "drop", { max: 100 }],
    same_enemy_minimum_percent: [REPEAT, "least", { max: 100 }],
})

//-----------------SALDO------------------------//
const BALANCE = "fox:pontos"
const EARNED = "fox:pontos_total" // tudo o que já ganhou, sem descontar o gasto: é o que vai definir o rank
const read = (player, key) => Number(player.getDynamicProperty(key) ?? 0)
export const pointsOf = player => read(player, BALANCE)

export function addPoints(player, amount) {
    player.setDynamicProperty(BALANCE, pointsOf(player) + amount)
    player.setDynamicProperty(EARNED, read(player, EARNED) + amount)
}
/** false, sem gastar nada, se não der para pagar */
export function spendPoints(player, amount) {
    if (pointsOf(player) < amount) return false
    player.setDynamicProperty(BALANCE, pointsOf(player) - amount)
    return true
}

//-----------------QUEM FERIU------------------------//
// Guardado a cada golpe, porque muitos jutsus matam sem dizer de quem foi (fogo, kill)
const HOSTILE = ["monster", "hoglin"]
const CREDIT = 600, BOSS_CREDIT = 12000 // ticks que um golpe ainda conta: 30 s, e 10 min nos chefes
const hits = new Map() // id do inimigo -> { value, boss, type, last: id do último a ferir, tick, players: Set de ids }

const isBoss = target => target.typeId in BOSSES
const isHostile = target => !target.typeId.startsWith("fox:") && HOSTILE.some(family => target.matches({ families: [family] }))
/** Monstro ou chefe ainda vivo: bichos, jogadores, clones e o boneco de treino não contam */
export const isEnemy = target => target.isValid() && (isBoss(target) || isHostile(target)) && target.getComponent("minecraft:health")?.currentValue > 0

function valueOf(target) {
    if (isBoss(target)) return BOSSES[target.typeId]
    if (!isHostile(target)) return 0
    return Math.max(1, Math.round((target.getComponent("minecraft:health")?.effectiveMax ?? 0) * POINTS.perHealth))
}

function remember(target, player) {
    const now = mc.system.currentTick
    let hit = hits.get(target.id)
    if (!hit) {
        const value = valueOf(target)
        if (!value) return
        hits.set(target.id, hit = { value, boss: isBoss(target), type: target.typeId, last: player.id, tick: now, players: new Set() })
    }
    hit.last = player.id
    hit.tick = now
    hit.players.add(player.id)
}

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
    const player = damageSource.damagingEntity
    if (!(player instanceof mc.Player) || hurtEntity instanceof mc.Player || !hurtEntity.isValid()) return
    remember(hurtEntity, player)
})

const expired = ({ boss, tick }) => mc.system.currentTick - tick > (boss ? BOSS_CREDIT : CREDIT)
mc.system.runInterval(() => {
    for (const [id, hit] of hits) if (expired(hit)) hits.delete(id)
}, 200)

//-----------------RECOMPENSA------------------------//
const kills = new Map() // id do jogador -> Map(tipo do inimigo -> ticks das mortes recentes)
function afterRepeats(player, type, value) {
    if (!kills.has(player.id)) kills.set(player.id, new Map())
    const own = kills.get(player.id), now = mc.system.currentTick
    const recent = (own.get(type) ?? []).filter(tick => now - tick < REPEAT.window)
    recent.push(now)
    own.set(type, recent)
    const extra = Math.max(0, recent.length - REPEAT.free)
    return Math.max(1, Math.round(value * Math.max(REPEAT.least, 100 - extra * REPEAT.drop) / 100))
}

// O que entra quase junto (um jutsu que mata vários) aparece num aviso só
const notices = new Map() // id do jogador -> soma
function notice(player, amount) {
    const waiting = notices.has(player.id)
    notices.set(player.id, (notices.get(player.id) ?? 0) + amount)
    if (!waiting) mc.system.runTimeout(() => {
        const total = notices.get(player.id)
        notices.delete(player.id)
        if (player.isValid()) player.onScreenDisplay.setActionBar(msg("§6", t("points_earned", total)))
    }, 6)
}

const defeatListeners = []
/** fn(player, type): para cada um que ganhou pontos por este inimigo, morto ou selado */
export const onDefeat = fn => defeatListeners.push(fn)
function announceDefeat(player, type) {
    for (const fn of defeatListeners) try { fn(player, type) } catch (error) { console.warn(`[points] ${error}`) }
}

function reward(id) {
    const hit = hits.get(id)
    hits.delete(id)
    if (!hit || expired(hit)) return
    for (const player of mc.world.getAllPlayers()) {
        if (hit.boss ? !hit.players.has(player.id) : hit.last !== player.id) continue
        const amount = hit.boss ? hit.value : afterRepeats(player, hit.type, hit.value)
        addPoints(player, amount)
        announceDefeat(player, hit.type)
        if (!hit.boss) {
            notice(player, amount)
            continue
        }
        // no chat, porque o selamento já usa o aviso do meio da tela
        player.sendMessage(msg("§6", t("points_earned", amount)))
        player.playSound("random.levelup", { pitch: 0.9 })
    }
}

/** O chefe foi selado em vez de morto: chamar antes de ele sumir. sealer conta mesmo sem tê-lo ferido */
export function rewardSealing(boss, sealer) {
    if (!boss.isValid()) return
    remember(boss, sealer)
    reward(boss.id)
}

mc.world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const { id } = deadEntity, killer = damageSource.damagingEntity
    if (killer instanceof mc.Player && !(deadEntity instanceof mc.Player) && deadEntity.isValid()) remember(deadEntity, killer)
    reward(id)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    kills.delete(playerId)
    notices.delete(playerId)
})

// Para testar: /function pontos dá 1000, e /scriptevent fox:pontos 250 dá 250. Não contam no total ganho
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
    if (id !== "fox:pontos" || !(sourceEntity instanceof mc.Player)) return
    const amount = Math.round(Number(message))
    if (!Number.isFinite(amount)) return
    sourceEntity.setDynamicProperty(BALANCE, Math.max(0, pointsOf(sourceEntity) + amount))
    notice(sourceEntity, amount)
})
