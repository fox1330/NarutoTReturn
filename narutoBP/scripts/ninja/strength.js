import * as mc from "@minecraft/server"
import { lockMovement } from "./inputLock.js"
import { maxLife } from "./lifeShare.js"
import { tune } from "./loadBalance.js"

// Força e tamanho do inimigo. Nenhum alvo barra mais os jutsus que prendem, puxam ou arremessam (menos o Kamui): os
// fortes cobram chakra a mais (overpower, em jutsus/elements/base.js), e aqui fica como segurar e mover cada um.

//-----------------CONFIGURAÇÃO------------------------//
// A força é a vida máxima: do jogador já com a forma, ou do Susanoo Perfeito. Percentuais sobre o custo do jutsu
const COST = { from: 100, perHundred: 25, perBlock: 5, max: 400 }
tune(["strong_enemies"], {
    counts_above_max_health: [COST, "from"], extra_chakra_percent_per_100_health: [COST, "perHundred", { max: 1000 }],
    extra_chakra_percent_per_block_of_size: [COST, "perBlock", { max: 1000 }], max_extra_chakra_percent: [COST, "max"],
})

// Medidas em blocos do que aparece na tela: a caixa de colisão destes é bem menor que o modelo
const SUSANOO = "fox:susanoo_perfeito", OWN_SHUKAKU = "fox:shukaku_tanuki" // o segundo é do Tanuki Neiri (jutsus/tanukiNeiri.js)
const RIDDEN = new Set([SUSANOO, OWN_SHUKAKU])
/** Corpos gigantes com um jogador na cabeça */
export const isRidden = target => RIDDEN.has(target.typeId)
const SIZES = {
    "fox:shukaku": { height: 30, width: 16 }, "fox:kurama": { height: 22, width: 14 }, [SUSANOO]: { height: 18, width: 7 }, [OWN_SHUKAKU]: { height: 24, width: 16 },
    "minecraft:ender_dragon": { height: 5, width: 10 }, "minecraft:wither": { height: 3.5, width: 2 }, "minecraft:warden": { height: 2.9, width: 1.2 },
}

//-----------------TAMANHO E FORÇA------------------------//
export const heightOf = target => SIZES[target.typeId]?.height ?? Math.max(0.6, target.getHeadLocation().y - target.location.y + 0.2)
export const widthOf = target => SIZES[target.typeId]?.width ?? 0.8
/** Grande demais para caber nas medidas de um jogador ou de um bicho comum */
export const isGiant = target => Math.max(heightOf(target), widthOf(target)) > 4.5

/** Em que o alvo está montado. O jogo dá erro nesta leitura quando a montaria acabou de sumir */
export function mountOn(target) {
    try { return target.getComponent("minecraft:riding")?.entityRidingOn } catch { }
}

/** Dentro do Susanoo Perfeito ou do próprio Shukaku, quem conta é ele, e não o jogador na cabeça */
export function bodyOf(target) {
    const mount = mountOn(target)
    return mount && isRidden(mount) ? mount : target
}

// O boneco de treino tem muita vida só para aguentar os testes
const lifeOf = target => target.typeId === "fox:boneco_treino" ? 0 : maxLife(target)

/** Quantos % do custo do jutsu este alvo cobra a mais. bySize: o jutsu também cresce com ele */
export function extraPercent(target, bySize = false) {
    const life = lifeOf(target), size = Math.max(heightOf(target), widthOf(target)) - 2
    return Math.min(COST.max, (life > COST.from ? life / 100 * COST.perHundred : 0) + (bySize ? Math.max(0, size) * COST.perBlock : 0))
}

// Chefes, golems e outros bichos fortes ignoram o empurrão do jogo (knockback_resistance), mas não um impulso
const resistsPush = target => !(target instanceof mc.Player) && lifeOf(target) >= 100

//-----------------SEGURAR E MOVER------------------------//
const bodies = new Map() // typeId -> { hold, launch, move }, para quem se move por conta própria (ninja/perfectSusanoo.js)
export const setBody = (typeId, actions) => bodies.set(typeId, actions)

const held = new Map(), stunned = new Map(), sealed = new Map() // id -> tick em que acaba
const until = (map, entity, ticks) => map.set(entity.id, Math.max(map.get(entity.id) ?? 0, mc.system.currentTick + ticks))
const lasts = (map, entity) => {
    if (mc.system.currentTick < (map.get(entity.id) ?? 0)) return true
    map.delete(entity.id)
    return false
}
/** Preso no lugar por um jutsu. O chefe Shukaku para de andar (boss/shukaku.js) */
export const isHeld = entity => lasts(held, entity)
/** Desmaiado: o chefe Shukaku também para de atacar */
export const isStunned = entity => lasts(stunned, entity)
export const stun = (entity, ticks) => until(stunned, entity, ticks)
/** Selado dentro da pirâmide (jutsus/shukakuSkills.js): não usa jutsus */
export const isSealedIn = entity => lasts(sealed, entity)
export const sealIn = (entity, ticks) => until(sealed, entity, ticks)

const dismount = target => {
    const mount = mountOn(target)
    if (mount) try { mount.getComponent("minecraft:rideable")?.ejectRider(target) } catch { }
}

/** Se dá para pegar com a mão ou prender: todos, menos quem está no criativo */
export const canBeHeld = target => !(target instanceof mc.Player) || target.getGameMode() !== mc.GameMode.creative

/** Prende por mais um tick. Jogador fica sem andar, mas continua mirando; os outros ficam no lugar */
export function holdStill(target, spot) {
    target = bodyOf(target)
    until(held, target, 3)
    const own = bodies.get(target.typeId)
    if (own) return own.hold(target)
    const isPlayer = target instanceof mc.Player
    dismount(target)
    if (isPlayer) lockMovement(target, 3)
    if (!isPlayer || Math.hypot(target.location.x - spot.x, target.location.y - spot.y, target.location.z - spot.z) > 0.4) target.teleport(spot, { keepVelocity: false })
}

// Os bichos param pela velocidade de andar. Quem sai do mundo parado fica marcado, para andar de novo quando voltar
const STOPPED = "fox:parado", stopped = new Map() // id -> { target, until }
function walkAgain(target) {
    if (!target.isValid()) return
    target.getComponent("minecraft:movement")?.resetToDefaultValue()
    target.setDynamicProperty(STOPPED, undefined)
}

/** Trava os pés por um tempo. Os que se movem por conta própria (os chefes Shukaku e Kurama e o Susanoo Perfeito) não param */
export function stopFor(target, ticks) {
    if (target instanceof mc.Player) {
        if (canBeHeld(target)) lockMovement(target, ticks)
        return
    }
    const movement = target.getComponent("minecraft:movement"), end = mc.system.currentTick + ticks, before = stopped.get(target.id)
    if (!movement || bodies.has(target.typeId) || target.typeId === "fox:shukaku" || target.typeId === "fox:kurama") return
    if (before) return before.until = Math.max(before.until, end)
    stopped.set(target.id, { target, until: end })
    target.setDynamicProperty(STOPPED, true)
    movement.setCurrentValue(0)
}
mc.system.runInterval(() => {
    for (const [id, { target, until: end }] of stopped) {
        if (target.isValid() && mc.system.currentTick < end) continue
        stopped.delete(id)
        try { walkAgain(target) } catch { }
    }
})
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (entity.isValid() && !stopped.has(entity.id) && entity.getDynamicProperty(STOPPED)) walkAgain(entity)
})

/** Leva o alvo para um ponto, preso */
export function carry(target, spot) {
    if (bodyOf(target).id !== target.id) return // vai junto com o corpo em que está
    until(held, target, 3)
    const own = bodies.get(target.typeId)
    if (own) return own.move(target, spot)
    dismount(target)
    target.teleport(spot, { keepVelocity: false })
}

/** Empurra quem ignora o empurrão comum. false: este é um alvo comum, e serve o empurrão do jogo */
export function launch(target, dir, strength, height) {
    const own = bodies.get(target.typeId), speed = Math.min(3, strength), velocity = { x: dir.x * speed, y: height, z: dir.z * speed }
    if (own) own.launch(target, velocity)
    else if (resistsPush(target)) {
        target.clearVelocity()
        target.applyImpulse(velocity)
    } else return false
    return true
}

mc.system.runInterval(() => { // os que já se foram
    for (const map of [held, stunned, sealed]) for (const [id, end] of map) if (mc.system.currentTick >= end) map.delete(id)
}, 200)
