import * as mc from "@minecraft/server"
import { chakraDownRate, chakraLeft } from "../../chakra.js"
import { absorb, absorberNear, canAbsorb, isAbsorbing, rememberCost } from "../../ninja/absorb.js"
import { dealDamage, dealLifeShare, expectedDamage } from "../../ninja/combat.js"
import { tryDodge } from "../../ninja/dodge.js"
import { asReturned, attackerOf, currentReturn, fanOnPath, isGuarded, turnBack } from "../../ninja/gunbai.js"
import { announceJutsu } from "../../ninja/jutsuEvents.js"
import { isHidden, isUntouchable } from "../../ninja/intangible.js"
import { isRising } from "../../ninja/rising.js"
import { awayFromWave, waveAt } from "../../ninja/repel.js"
import { blow, isSealing, makeSeals, SEAL_TICKS } from "../../ninja/seals.js"
import { isShielded } from "../../ninja/shield.js"
import { inShukaku } from "../../ninja/shukakuBody.js"
import { isOwnWood } from "../../ninja/woodLife.js"
import { bodyOf, canBeHeld, extraPercent, isSealedIn, launch, mountOn, stopFor } from "../../ninja/strength.js"
import { tune, tuneJutsu } from "../../ninja/loadBalance.js"
import { fail, msg, t } from "../../ninja/text.js"

// Base dos jutsus de fogo, vento, terra e água. Cada jutsu é uma função geradora:
// "yield 5" espera 5 ticks, e o jutsu para sozinho se o jogador morrer ou sair.

export const addVec = (a, b, scale = 1) => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale })
export const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })
export const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
export const yawOf = dir => Math.atan2(-dir.x, dir.z) * 180 / Math.PI

export function normalize(v) {
    const scaleSize = Math.hypot(v.x, v.y, v.z) || 1
    return { x: v.x / scaleSize, y: v.y / scaleSize, z: v.z / scaleSize }
}

// Direção da mira sem a altura; olhando reto para cima ou para baixo, usa o giro do corpo
export function frontOf(player) {
    const aim = player.getViewDirection()
    if (Math.hypot(aim.x, aim.z) > 0.05) return normalize({ x: aim.x, y: 0, z: aim.z })
    const yaw = player.getRotation().y * Math.PI / 180
    return { x: -Math.sin(yaw), y: 0, z: Math.cos(yaw) }
}

export function effect(dim, name, pos, scaleSize = 1, dir, color = { red: 0.35, green: 0.75, blue: 1 }) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", scaleSize)
    vars.setFloat("variable.t", mc.system.currentTick % 1200) // quadro das texturas animadas
    vars.setColorRGB("variable.cor", color)
    if (dir) {
        vars.setFloat("variable.dx", dir.x)
        vars.setFloat("variable.dy", dir.y)
        vars.setFloat("variable.dz", dir.z)
    }
    // falha em chunk não carregado; é só visual
    try { dim.spawnParticle(name, pos, vars) } catch { }
    checkAbsorb(dim, pos)
}

export function sound(dim, name, pos, volume = 1.5, pitch = 1) {
    try { dim.playSound(name, pos, { volume, pitch }) } catch { }
}

export function shakeCamera(player, strength, seconds) {
    try { player.runCommand(`camerashake add @a[r=30] ${strength} ${seconds} positional`) } catch { }
}

// Id do que o jogador está montando (o susanoo perfeito dele não é alvo)
export const mountOf = player => mountOn(player)?.id

// O que os próprios jutsus criam (família "jutsu") não é alvo: as lanças do Doryuusou se empurravam para o alto
const madeByJutsu = target => !!target.getComponent("minecraft:type_family")?.hasTypeFamily("jutsu")

export function canHurt(target, owner) {
    const player = attackerOf(owner) // um jutsu devolvido pela Gunbai é de quem o devolveu
    return target.isValid() && !isUntouchable(target) && target.id !== player.id && target.id !== mountOf(player) && target.hasComponent("minecraft:health") && !madeByJutsu(target) && !isOwnWood(target, player)
}

// Distância até o corpo do alvo (dos pés à cabeça), e não só até os pés
function bodyDistance(target, point) {
    const feet = target.location, head = target.getHeadLocation().y
    return distanceBetween({ ...feet, y: Math.max(feet.y, Math.min(head, point.y)) }, point)
}

export const targetsIn = (player, dim, center, radius) =>
    dim.getEntities({ location: center, maxDistance: radius + 4 })
        .filter(target => canHurt(target, player) && bodyDistance(target, center) <= radius)

export function shove(target, dir, strength, height) {
    if (isShielded(target) || isAbsorbed(target)) return
    try { target.applyKnockback(dir.x, dir.z, strength, height) } catch { } // nem todo alvo aceita empurrão
}

let current = { jutsu: "" } // o jutsu que está rodando neste instante (ver runJutsu)
const NONE = current

//-----------------CAMINHO PRETA------------------------//
// Um jutsu que chega perto de quem está absorvendo (ninja/absorb.js) acaba no próximo passo dele, e o que ainda faria
// neste não vale mais. O "finally" dele roda como sempre e limpa o que ele criou.
function takeAway(absorber, pos) {
    current.absorbed = true
    absorb(absorber, current, current.jutsu, current.spent, pos, current.player)
}
function checkAbsorb(dim, pos) {
    if (current === NONE || current.absorbed || current.jutsu === "rin_preta" || !canAbsorb(current.jutsu)) return
    const absorber = absorberNear(dim, pos, current.player.id)
    if (absorber) return takeAway(absorber, pos)
    // uma onda que repele desfaz o jutsu que ela alcança. O que está no corpo de quem usou (escudos, domos) continua, e uma onda não desfaz a outra
    const wave = current.jutsu === "areia_rajada" ? undefined : waveAt(dim, pos, current.player.id)
    if (wave && wave !== current.turned && distanceBetween(pos, current.player.location) > 4) current.absorbed = true
}
/** true se este jutsu não pega neste alvo: foi absorvido pelo Caminho Preta, ou o alvo está atrás da Gunbai erguida */
export const isAbsorbed = target => absorbedBy(target) || (current !== NONE && isGuarded(target, current.jutsu, attackerOf(current.player)))
// true se este jutsu já foi absorvido, ou se acaba de ser, por ter chegado no alvo
function absorbedBy(target) {
    if (current === NONE) return isAbsorbing(target) // empurrão que vem de fora de um jutsu
    if (!canAbsorb(current.jutsu)) return false
    if (!current.absorbed && target.id !== current.player.id && isAbsorbing(target)) takeAway(target, up(target.location, 1))
    return !!current.absorbed
}
/** Para o "finally" de um jutsu saber se ele acabou por ter sido absorvido */
export const endedAbsorbed = () => !!current.absorbed
/** Chakra que o jutsu cobra além do custo inicial: também vai para quem o absorver */
export function spendMore(player, chakra) {
    chakraDownRate(player, chakra)
    if (current !== NONE) current.spent += chakra
}

//-----------------INIMIGOS FORTES------------------------//
// Quanto mais forte o alvo, mais chakra custa prendê-lo ou movê-lo (ninja/strength.js)
const strongCost = (cost, target, bySize) => Math.round(cost * extraPercent(target, bySize) / 100)

/** Para o prepare de um jutsu de um alvo só: { extra } a cobrar com spendMore, ou { error } se falta chakra */
export function priceAgainst(player, cost, target, bySize = true) {
    const extra = strongCost(cost, target, bySize)
    return player.getProperty("fox:chakra") < cost + extra ? fail("low_chakra", cost + extra) : { extra }
}

/** true se este jutsu pode prender ou mover o alvo. Cobra uma vez por alvo; sem chakra para isso, só o dano sai */
export function overpower(player, target) {
    const body = bodyOf(target)
    if (!canBeHeld(body)) return false
    const extra = current === NONE || currentReturn() ? 0 : strongCost(current.cost, body)
    if (extra <= 0) return true
    const paid = current.paid ??= new Map()
    if (!paid.has(body.id)) {
        const enough = chakraLeft(player) >= extra
        paid.set(body.id, enough)
        if (enough) spendMore(player, extra)
        else player.onScreenDisplay.setActionBar(msg("§c", t("strong.no_chakra", extra)))
    }
    return paid.get(body.id)
}

/** Empurrão que move qualquer um, para os jutsus feitos para puxar ou arremessar */
export function force(player, target, dir, strength, height) {
    if (isShielded(target) || isAbsorbed(target)) return
    const body = bodyOf(target)
    if (extraPercent(body) > 0 && !overpower(player, body)) return
    try { if (launch(body, dir, strength, height)) return } catch { return }
    shove(target, dir, strength, height)
}

// Quanto o jutsu vai tirar, já com os atributos, os olhos e a forma do jogador (ninja/combat.js)
export const damageOf = (player, damage) => expectedDamage(player, damage, current.jutsu)

// jutsu: id do que feriu, só para quem não passa por register
export function hurt(player, target, damage, jutsu = current.jutsu) {
    if (current === NONE || !absorbedBy(target)) dealDamage(player, target, damage, jutsu)
}

/** isAbsorbed para os que agarram. Se foi a Gunbai que segurou, o que ele faria no total (damage) volta para quem o usou */
export function grabStopped(player, target, damage) {
    if (!isAbsorbed(target)) return false
    hurt(player, target, damage) // no Caminho Preta, não faz nada
    return true
}

/** Tira uma parte da vida atual do alvo, em %. Nada aumenta nem diminui */
export function hurtShare(player, target, percent, jutsu = current.jutsu) {
    if (current === NONE || !absorbedBy(target)) dealLifeShare(player, target, percent, jutsu)
}

export function ignite(target, seconds) {
    if (isAbsorbed(target)) return
    try { if (seconds > 0) target.setOnFire(seconds, true) } catch { } // nem todo alvo pega fogo
}

/** Trava os pés do alvo, sem lentidão: ela fecharia o campo de visão */
export function paralyze(target, ticks) {
    if (ticks > 0 && !isAbsorbed(target)) stopFor(target, ticks)
}

// Altura do chão perto de um ponto: procura de cima para baixo. undefined = sem chão por perto
export function groundAt(dim, pos, above = 3, below = 6) {
    try {
        const r = dim.getBlockFromRay(up(pos, above), { x: 0, y: -1, z: 0 }, { maxDistance: above + below, includePassableBlocks: false })
        return r && r.block.location.y + 1
    } catch { return undefined }
}

// Ponto que a mira está tocando (bloco ou entidade)
export function aimPoint(player, reach) {
    const eyes = player.getHeadLocation()
    const dir = player.getViewDirection()
    const entity = player.dimension.getEntitiesFromRay(eyes, dir, { maxDistance: reach }).find(r => canHurt(r.entity, player))
    const blockEntity = player.dimension.getBlockFromRay(eyes, dir, { maxDistance: reach, includePassableBlocks: false })
    const toBlock = blockEntity ? distanceBetween(eyes, addVec(blockEntity.block.location, { x: 0.5, y: 0.5, z: 0.5 })) : reach
    return addVec(eyes, dir, Math.min(entity?.distance ?? reach, toBlock))
}

// Quem está na mira: o que o olhar toca ou, sem ninguém nele, o mais perto do ponto. Dentro do Susanoo Perfeito, é ele
export function aimedTarget(player, reach, radius, accept = () => true) {
    const eyes = player.getHeadLocation(), dir = player.getViewDirection(), dim = player.dimension
    const wall = dim.getBlockFromRay(eyes, dir, { maxDistance: reach, includePassableBlocks: false })
    const free = wall ? distanceBetween(eyes, addVec(wall.block.location, { x: 0.5, y: 0.5, z: 0.5 })) : reach
    const touched = dim.getEntitiesFromRay(eyes, dir, { maxDistance: reach }).find(r => r.distance <= free && canHurt(r.entity, player) && accept(r.entity))?.entity
    if (touched) return bodyOf(touched)
    const aim = aimPoint(player, reach)
    const near = targetsIn(player, dim, aim, radius).filter(accept).sort((a, b) => distanceBetween(a.location, aim) - distanceBetween(b.location, aim))[0]
    return near && bodyOf(near)
}

// Esfera que voa em linha reta até bater em alguém, em um bloco ou no alcance máximo.
// Uma onda que repele (ninja/repel.js) ou a Gunbai (ninja/gunbai.js) mudam dir, o mesmo objeto de quem chamou, e avisam em onTurn.
// No fim, devolve o estado para asReturned, se ele voltou com a Gunbai
export function* projectileJutsu(player, { dim, pos, dir, speed, reach, radius, onFly, onHit, onTurn }) {
    let turned, back
    const dodged = new Set() // quem desviou com o sharingan: o projétil passa por ele
    const canHit = target => !dodged.has(target.id) && (!tryDodge(target, dir) || !dodged.add(target.id))
    const meetWave = () => {
        const wave = waveAt(dim, pos, player.id, radius)
        if (!wave || wave === turned) return
        turned = current.turned = wave
        Object.assign(dir, awayFromWave(wave, pos))
        sound(dim, "dig.sand", pos, 2, 0.6)
        onTurn?.()
    }
    // um passo do voo. true quando ele acaba
    const fly = t => {
        meetWave()
        const impactHit = dim.getBlockFromRay(pos, dir, { maxDistance: speed + 0.3, includePassableBlocks: false })
        // o raio acerta a caixa de colisão inteira (chefes largos); a esfera perdoa tiros de raspão
        const free = impactHit ? distanceBetween(pos, addVec(impactHit.block.location, { x: 0.5, y: 0.5, z: 0.5 })) : speed
        const target = dim.getEntitiesFromRay(pos, dir, { maxDistance: Math.min(speed, free) }).map(r => r.entity).find(e => canHurt(e, player) && canHit(e))
            ?? [0, 0.5, 1].filter(f => speed * f <= free).flatMap(f => targetsIn(player, dim, addVec(pos, dir, speed * f), radius)).find(canHit)
        if (target || impactHit) {
            onHit(pos, target)
            return true
        }
        pos = addVec(pos, dir, speed)
        meetWave()
        onFly(pos, t)
        return false
    }
    for (let traveled = 0, t = 0; traveled < reach; traveled += speed, t++) {
        const shooter = back?.by ?? player, guard = fanOnPath(dim, pos, dir, speed, shooter, radius, current.jutsu)
        if (guard) {
            back = turnBack(guard, player, shooter, pos, dir)
            traveled = 0
            dodged.clear()
            onTurn?.()
        }
        if (asReturned(back, () => fly(t))) return back
        yield 1
    }
    asReturned(back, () => onHit(pos))
    return back
}

const isAlive = player => player.isValid() && player.getComponent("minecraft:health").currentValue > 0

function runJutsu(player, { item: name, cost, holdable, cooldownAtEnd }, jutsu, onFinish) {
    let wait = 0
    announceJutsu(player, name, "start", !!(holdable || cooldownAtEnd))
    const ownRun = { jutsu: name, player, cost, spent: cost, absorbed: false }
    const interval = mc.system.runInterval(() => {
        if (wait-- > 0 && player.isValid() && !ownRun.absorbed) return
        let ended = true
        current = ownRun
        try {
            if (isAlive(player) && !ownRun.absorbed) {
                const step = jutsu.next()
                ended = step.done
                wait = (step.value ?? 1) - 1
            }
        } catch (error) {
            console.warn(`[${name}] ${error}`) // comum ao entrar em chunk não carregado
        } finally {
            current = NONE
        }
        if (!ended) return
        mc.system.clearRun(interval)
        current = ownRun
        try {
            jutsu.return() // executa o "finally" do jutsu, que limpa o que ele criou
        } catch (error) {
            console.warn(`[${name}] ${error}`)
        } finally {
            current = NONE
            onFinish?.()
            announceJutsu(player, name, "end")
        }
    })
}

const JUTSUS = new Map()
const ITEM_COOLDOWNS = new Map() // recarga original de cada jutsu, igual à do item
const runningJutsus = new Set() // "id do jogador item" dos jutsus com cooldownAtEnd

/**
 * item: id do item, sem "fox:". cost: chakra. cooldown: segundos (igual à do item; os de segurar não têm no item).
 * holdable (opcional): true para jutsus que carregam com o botão apertado; execute recebe também a carga (charge),
 *   e charge.holding() diz se o botão continua apertado. A recarga começa quando o jutsu acaba.
 *   Quem faz uma versão rápida no toque pode trocar a recarga em charge.cooldown.
 * cooldownAtEnd (opcional): a recarga só começa quando o jutsu acaba.
 * prepare (opcional): devolve o que o jutsu precisa, ou fail(...), que mostra o erro e não gasta chakra.
 * sneakUse (opcional): o que o item faz agachado, no lugar do jutsu. sneakItem: o nome da recarga desse uso, posta com
 *   startUseCooldown. O item não pode ter minecraft:cooldown, senão a recarga do jutsu barra também o uso agachado.
 * ownCooldown (opcional): true quando o item não tem minecraft:cooldown, porque usar de novo faz outra coisa (a estaca do Mokuton).
 * takeOver (opcional): chamado antes de tudo; true diz que o uso já foi resolvido (o Kamui, com o jogador sumido).
 * tuneAt (opcional): onde fica no balance.js, para o que não é um jutsu da lista de config.js (as chaleiras do selamento).
 * gesture (opcional): animation.jutsu.* que toca quando o jutsu sai, depois dos selos de mão.
 * breath (opcional): só para jutsus que saem da boca, no lugar do gesture. Ticks do começo ao fim do sopro, ou uma função que os devolve.
 * inBody (opcional): true para os que também saem com o Shukaku no controle (jutsus/tanukiNeiri.js). Os outros não.
 * noSeals (opcional): true para o que não usa selos de mão (olhos e mantos) e por isso sai na hora.
 * settings (opcional): o que mais pode ser mudado no balance.js, além do custo e da recarga (ver tune em ninja/loadBalance.js).
 */
export function register(jutsu) {
    JUTSUS.set(`fox:${jutsu.item}`, jutsu)
    ITEM_COOLDOWNS.set(jutsu.item, jutsu.cooldown)
    rememberCost(jutsu)
    const fields = { chakra_cost: [jutsu, "cost"], cooldown_seconds: [jutsu, "cooldown", { max: 3600 }], ...jutsu.settings }
    if (jutsu.tuneAt) tune(jutsu.tuneAt, fields)
    else tuneJutsu(jutsu.item, fields)
}

// O item também traz uma recarga (minecraft:cooldown), que o jogo pode pôr por cima desta; por isso a que foi
// mudada no balance.js é posta de novo no tick seguinte
export function startCooldown(player, category, seconds, changed) {
    const put = () => { if (player.isValid()) player.startItemCooldown(category, Math.round(seconds * 20)) }
    put()
    if (changed) mc.system.run(put)
}
const startJutsuCooldown = (player, jutsu) => startCooldown(player, jutsu.item, jutsu.cooldown, jutsu.cooldown !== ITEM_COOLDOWNS.get(jutsu.item))

//-----------------BOTÃO SEGURADO------------------------//
const charges = new Map() // id do jogador -> carga do jutsu que ele está usando

function newCharge(player, item) {
    const slot = player.selectedSlotIndex
    const charge = {
        item, letGo: false, hasStart: false, lastUse: mc.system.currentTick,
        holding() {
            if (charge.letGo || !player.isValid() || player.selectedSlotIndex !== slot) return false
            // sem o evento de início, o botão apertado aparece como usos repetidos
            return charge.hasStart || mc.system.currentTick - charge.lastUse < 8
        },
    }
    return charge
}

// Itens de segurar não têm minecraft:cooldown: o jogo começaria a recarga sozinho no instante do aperto,
// antes de o script rodar, e o jutsu seria barrado por ela (MCPE-182991). A recarga deles fica aqui.
const cooldowns = new Map() // "id do jogador item" -> tick em que o jutsu volta
export const cooldownOf = (player, item) => Math.max(0, (cooldowns.get(`${player.id} ${item}`) ?? 0) - mc.system.currentTick)

export const startUseCooldown = (player, item, seconds) => cooldowns.set(`${player.id} ${item}`, mc.system.currentTick + Math.round(seconds * 20))
const hasOwnCooldown = jutsu => jutsu.holdable || jutsu.sneakUse || jutsu.ownCooldown // os que não têm minecraft:cooldown no item

// Com o botão apertado o jogo repete o uso: só o primeiro liga ou desliga
const sneakPresses = new Map() // id do jogador -> tick do último uso agachado
function useSneaking(player, jutsu) {
    const now = mc.system.currentTick, repeated = now - (sneakPresses.get(player.id) ?? -100) < 8
    sneakPresses.set(player.id, now)
    if (repeated) return
    const missing = cooldownOf(player, jutsu.sneakItem)
    if (missing > 0) return player.onScreenDisplay.setActionBar(msg("§7", t("cooldown", Math.ceil(missing / 20))))
    jutsu.sneakUse(player)
}
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => sneakPresses.delete(playerId))

// /scriptevent fox:diagnostico liga e desliga: mostra no chat o que o jogo avisa ao usar um jutsu
let diagnostics = false
const report = (player, text) => { if (diagnostics) player.sendMessage(`§8[${mc.system.currentTick}] §7${text}`) }
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:diagnostico" || !(sourceEntity instanceof mc.Player)) return
    diagnostics = !diagnostics
    sourceEntity.sendMessage(msg("§b", t(diagnostics ? "diagnostics.on" : "diagnostics.off")))
})

const lastWarnings = new Map() // jogador e item -> tick do último aviso de que não dá para usar
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => { for (const key of lastWarnings.keys()) if (key.startsWith(playerId)) lastWarnings.delete(key) })
// Os selos de mão vêm antes, e só depois o jutsu sai
function* perform(player, jutsu, context, charge) {
    if (!jutsu.noSeals) {
        yield SEAL_TICKS - 1 // o primeiro passo de um jutsu já é no tick seguinte ao uso
        // a mira pode ter mudado durante os selos; sem um alvo novo, vale o do começo
        const fresh = jutsu.prepare?.(player)
        if (fresh && !fresh.error) context = fresh
    }
    if (jutsu.breath) blow(player, typeof jutsu.breath === "function" ? jutsu.breath() : jutsu.breath)
    if (jutsu.gesture) player.playAnimation(`animation.jutsu.${jutsu.gesture}`, { blendOutTime: 0.2 })
    yield* jutsu.execute(player, context, charge)
}

function use(player, itemStack) {
    const jutsu = JUTSUS.get(itemStack.typeId)
    if (!jutsu || jutsu.takeOver?.(player) || isHidden(player) || isRising(player)) return
    if (inShukaku(player) && !jutsu.inBody) return
    if (isSealedIn(player)) return player.onScreenDisplay.setActionBar(msg("§c", t("shukaku.no_jutsu")))
    if (jutsu.sneakUse && player.isSneaking) return useSneaking(player, jutsu)
    const inUse = charges.get(player.id)
    if (inUse && jutsu.holdable) { // o mesmo aperto ainda está valendo
        if (inUse.item === jutsu.item) inUse.lastUse = mc.system.currentTick
        return
    }
    if (isSealing(player)) return // as mãos já estão em outro jutsu
    const missing = hasOwnCooldown(jutsu) ? cooldownOf(player, jutsu.item) : player.getItemCooldown(jutsu.item)
    if (missing > 0) {
        report(player, `on cooldown: ${missing} ticks`)
        if (hasOwnCooldown(jutsu)) player.onScreenDisplay.setActionBar(msg("§7", t("cooldown", Math.ceil(missing / 20))))
        return
    }
    const key = `${player.id} ${jutsu.item}`
    if (runningJutsus.has(key)) return
    if (player.getProperty("fox:chakra") < jutsu.cost) {
        player.sendMessage(msg("§c", t("error.low_chakra", jutsu.cost)))
        return
    }
    const context = jutsu.prepare?.(player)
    if (context?.error) {
        // com o botão apertado o jogo repete o uso: sem isto o mesmo aviso encheria o chat
        const now = mc.system.currentTick
        if (now - (lastWarnings.get(key) ?? -100) > 25) player.sendMessage(msg("§c", context.error))
        lastWarnings.set(key, now)
        return
    }
    chakraDownRate(player, jutsu.cost)
    if (!jutsu.noSeals) makeSeals(player)
    if (jutsu.cooldownAtEnd) {
        runningJutsus.add(key)
        runJutsu(player, jutsu, perform(player, jutsu, context), () => {
            runningJutsus.delete(key)
            if (player.isValid()) startJutsuCooldown(player, jutsu)
        })
        return
    }
    if (!jutsu.holdable) {
        if (hasOwnCooldown(jutsu)) startUseCooldown(player, jutsu.item, jutsu.cooldown)
        else startJutsuCooldown(player, jutsu)
        runJutsu(player, jutsu, perform(player, jutsu, context))
        return
    }
    const { id } = player, charge = newCharge(player, jutsu.item)
    charges.set(id, charge)
    runJutsu(player, jutsu, perform(player, jutsu, context, charge), () => {
        charges.delete(id)
        cooldowns.set(`${id} ${jutsu.item}`, mc.system.currentTick + (charge.cooldown ?? jutsu.cooldown) * 20)
    })
}

mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (JUTSUS.has(itemStack.typeId)) report(source, `itemUse ${itemStack.typeId}`)
    use(source, itemStack)
})
mc.world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    if (!JUTSUS.get(itemStack.typeId)?.holdable) return
    report(source, `itemStartUse ${itemStack.typeId}`)
    const before = charges.get(source.id)
    if (!before) use(source, itemStack) // os dois eventos podem chegar em qualquer ordem
    const charge = charges.get(source.id)
    if (charge && charge.item === itemStack.typeId.replace("fox:", "") && !charge.letGo) charge.hasStart = true
})
const release = event => ({ source }) => {
    const charge = charges.get(source.id)
    if (!charge) return
    report(source, event)
    charge.letGo = true
}
mc.world.afterEvents.itemStopUse.subscribe(release("itemStopUse"))
mc.world.afterEvents.itemReleaseUse.subscribe(release("itemReleaseUse"))
