import * as mc from "@minecraft/server"
import { absorbHit } from "./absorb.js"
import { COMBAT, JUTSU_BOOST, JUTSUS, PER_LEVEL } from "./config.js"
import { domuTaijutsu, soften } from "./domu.js"
import { attackerOf, returnedPower, sendBack } from "./gunbai.js"
import { isUntouchable } from "./intangible.js"
import { announceHit } from "./jutsuEvents.js"
import { currentLife, takeLife } from "./lifeShare.js"
import { natureBonus } from "./mastery.js"
import { blockHit } from "./shield.js"
import { activeForm, eyeBonus, levelOf } from "./playerData.js"
import { bodyOf } from "./strength.js"

// Quanto de dano um golpe causa, igual para jogador, bicho, chefe ou boneco de treino:
//   jutsu:         dano base x ninjutsu x bônus dos olhos no ninjutsu x multiplicador geral (e x o do selo solto)
//                  Os de um elemento que não é o de nascença saem mais fracos até ter maestria (mastery.js)
//   corpo a corpo: dano base x taijutsu x bônus dos olhos no taijutsu x bônus da forma x multiplicador geral
// O taijutsu e a forma só entram nos jutsus se o balance.js ligar (JUTSU_BOOST, em config.js).
// Depois disso, só a armadura e a resistência do alvo diminuem o que chega nele.

const MELEE = new Set(["punch", "susanoo_sword"]) // o resto é jutsu
const LIGHTNING = new Set(JUTSUS.filter(({ element }) => element === "raio").map(({ id }) => id)) // quebram a pele do Domu
const BY_ID = new Map(JUTSUS.map(jutsu => [jutsu.id, jutsu]))
const plus = percent => 1 + percent / 100
const taijutsuOf = player => player.getProperty("fox:statemultiplier") || 1

// Quanto o ninjutsu multiplica qualquer jutsu, já com os olhos
export const ninjutsuOf = player => plus(levelOf(player, "ninjutsu") * PER_LEVEL.ninjutsu) * plus(eyeBonus(player).ninjutsu)
const formBonus = player => plus(activeForm(player)?.bonus ?? 0)
const unsealedBonus = player => plus(activeForm(player)?.jutsuBonus ?? 0) // só com o selo solto (unseal.js)
const multiplierOf = (player, jutsu) => MELEE.has(jutsu)
    ? taijutsuOf(player) * plus(eyeBonus(player).taijutsu) * formBonus(player) * plus(domuTaijutsu(player))
    : ninjutsuOf(player) * natureBonus(player, BY_ID.get(jutsu)) * unsealedBonus(player) * (JUTSU_BOOST.taijutsu ? taijutsuOf(player) : 1) * (JUTSU_BOOST.modes ? formBonus(player) : 1)

// O dano sai sempre inteiro, e o que falta fica para o próximo acerto. Arredondar cada um sozinho
// multiplicaria os jutsus de muitos acertos fracos em níveis baixos
const leftovers = new Map() // id de quem ataca -> Map("id do alvo jutsu" -> sobra)
function integer(player, target, jutsu, damage) {
    let own = leftovers.get(player.id)
    if (!own || own.size > 500) leftovers.set(player.id, own = new Map()) // não cresce sem fim com os bichos que já morreram
    const key = `${target.id} ${jutsu}`, total = damage + (own.get(key) ?? 0.5), pullOut = Math.floor(total + 1e-6)
    own.set(key, total - pullOut)
    return pullOut
}

// Quem feriu o boneco de treino por último, e com o quê: parte do dano chega ao jogo sem dizer de quem é
export const lastStrike = new Map() // id do boneco -> { jogador, jutsu, tick }

export const expectedDamage = (player, damage, jutsu) => damage * multiplierOf(player, jutsu) * COMBAT.global

// Quem ataca e quem é atacado de verdade. Com a Gunbai (gunbai.js), o jutsu pode ser de quem o devolveu, ou voltar agora para quem o usou.
function sidesOf(player, target, jutsu) {
    const attacker = attackerOf(player)
    return !MELEE.has(jutsu) && !isUntouchable(target) && sendBack(target, jutsu, attacker) ? [target, bodyOf(attacker), true] : [attacker, target, false]
}

/** Fere o alvo. jutsu: id do que causou o dano. extra: soma direto no dano, sem aumento nenhum (a arma na mão).
 *  Acertos muito fracos podem não tirar nada, e somam no próximo */
export function dealDamage(player, hit, damage, jutsu, extra = 0) {
    const [attacker, target, back] = sidesOf(player, hit, jutsu), full = expectedDamage(player, damage, jutsu) + extra // a força é sempre a de quem usou
    const power = returnedPower(full, back)
    if (isUntouchable(target) || (!MELEE.has(jutsu) && absorbHit(target, jutsu, attacker)) || blockHit(target, power, attacker)) return
    if (target.typeId === "fox:boneco_treino") lastStrike.set(target.id, { player: attacker, jutsu, tick: mc.system.currentTick })
    announceHit(attacker, target, jutsu) // antes do dano: o golpe que mata também conta
    if (LIGHTNING.has(jutsu)) soften(target, true)
    const total = integer(attacker, target, jutsu, power)
    try { if (total > 0) target.applyDamage(total, { cause: mc.EntityDamageCause.entityAttack, damagingEntity: attacker }) } catch { }
}

/** Tira uma parte da vida atual (percent), sem influência de atributo, olho ou modo (jutsus/sixPaths.js) */
export const dealLifeShare = (player, target, percent, jutsu) => dealExact(player, target, currentLife(target) * Math.min(100, percent) / 100, jutsu)

/** Tira sempre o mesmo tanto de vida: nada de quem usa aumenta, e nada do alvo diminui */
export function dealExact(player, target, damage, jutsu) {
    if (isUntouchable(target) || absorbHit(target, jutsu, player) || blockHit(target, damage, player)) return
    if (target.typeId === "fox:boneco_treino") lastStrike.set(target.id, { player, jutsu, tick: mc.system.currentTick })
    takeLife(player, target, damage)
}

//-----------------REGENERAÇÃO------------------------//
// Quem levou qualquer dano fica um tempo sem a regeneração das formas
const wounded = new Map() // id do jogador -> tick em que volta a regenerar
export const regenerationPaused = player => mc.system.currentTick < (wounded.get(player.id) ?? 0)
mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
    if (damage > 0) wounded.set(hurtEntity.id, mc.system.currentTick + COMBAT.regenerationPause * 20)
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    wounded.delete(playerId)
    leftovers.delete(playerId)
})
