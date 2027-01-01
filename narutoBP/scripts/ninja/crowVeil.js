import * as mc from "@minecraft/server"
import { feathers, gatherCrows, scatterCrows } from "./crows.js"
import { isHidden, veiled } from "./intangible.js"
import { onJutsu } from "./jutsuEvents.js"
import { isShielded, lowerShield, raiseShield } from "./shield.js"
import { msg, t } from "./text.js"

// Genjutsu: Sharingan, no toque: o próximo golpe que acertar o jogador desfaz o corpo dele em corvos, e ele some por alguns
// segundos, ou até ferir alguém. Do toque até o corpo voltar, nada o fere: o escudo é o de ninja/shield.js.
// ready: segundos esperando o golpe. invisible: segundos sumido
export const VEIL = { ready: 10, invisible: 5 }
const BODY = "fox:kamui_corpo" // "oculto" tira o corpo desenhado (entity/jogador/player.entity.json, no resource pack)
const WAITING = "fox:corvos" // com ela, queda, fogo e outros danos que não são golpes não ferem nem disparam os corvos (damage_sensor do entities/jogador/player.json)
const BACK = 12 // ticks dos corvos se juntando antes de o corpo voltar
const now = () => mc.system.currentTick
const untouched = () => { } // o escudo de quem já virou corvos: barra tudo, sem fazer mais nada
const armed = new Map() // id do jogador -> { player, until, onHit }

function sound(player, name, volume, pitch) {
    try { player.dimension.playSound(name, player.location, { volume, pitch }) } catch { }
}

/** false se outro escudo já o protege */
export function armVeil(player) {
    if (isShielded(player) || veiled.has(player.id)) return false
    const onHit = () => scatter(player)
    armed.set(player.id, { player, until: now() + VEIL.ready * 20, onHit })
    raiseShield(player, onHit)
    player.setProperty(WAITING, true)
    player.playSound("respawn_anchor.charge", { pitch: 1.5, volume: 0.6 })
    return true
}

function scatter(player) {
    if (!armed.delete(player.id)) return
    player.setProperty(WAITING, false)
    raiseShield(player, untouched)
    scatterCrows(player.dimension, player.location)
    sound(player, "mob.bat.takeoff", 2, 0.6)
    sound(player, "mob.parrot.idle", 2, 0.5)
    if (isHidden(player)) return lowerShield(player, untouched) // no Kamui, nada já o fere
    veiled.set(player.id, { player, until: now() + VEIL.invisible * 20, returning: false })
    player.setProperty(BODY, "oculto")
    hide(player)
}

const hide = player => player.addEffect("invisibility", 40, { amplifier: 0, showParticles: false })

/** O corpo volta */
export function reveal(player) {
    if (!veiled.delete(player.id) || !player.isValid()) return
    lowerShield(player, untouched)
    player.removeEffect("invisibility")
    if (!isHidden(player) && player.getProperty(BODY) === "oculto") player.setProperty(BODY, "none")
    feathers(player.dimension, player.location)
    sound(player, "mob.bat.takeoff", 1.2, 0.8)
}

mc.system.runInterval(() => {
    for (const [id, { player, until, onHit }] of armed) {
        if (player.isValid() && player.getComponent("minecraft:health").currentValue > 0 && now() < until) {
            if (!isShielded(player)) raiseShield(player, onHit) // um domo ou escudo de areia ficou no lugar e acabou
            if (now() % 20 === 0) player.onScreenDisplay.setActionBar(msg("§c", t("genjutsu.ready", Math.ceil((until - now()) / 20))))
            continue
        }
        armed.delete(id)
        lowerShield(player, onHit)
        if (player.isValid()) player.setProperty(WAITING, false)
    }
    for (const veil of [...veiled.values()]) {
        const { player, until } = veil, left = until - now()
        if (!player.isValid()) veiled.delete([...veiled].find(([, other]) => other === veil)[0])
        else if (left <= 0 || player.getComponent("minecraft:health").currentValue <= 0) reveal(player)
        else {
            if (!isShielded(player)) raiseShield(player, untouched)
            if (left <= BACK && !veil.returning) {
                veil.returning = true
                gatherCrows(player.dimension, player.location)
            }
            if (left % 20 === 0) {
                hide(player)
                player.onScreenDisplay.setActionBar(msg("§8", t("genjutsu.unseen", Math.ceil(left / 20))))
            }
        }
    }
})

// Ferir alguém mostra o jogador. Sumir pelo Kamui também troca um pelo outro
const strike = attacker => { if (attacker && veiled.has(attacker.id)) reveal(/** @type {mc.Player} */ (attacker)) }
mc.world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => strike(damagingEntity))
mc.world.afterEvents.entityHurt.subscribe(({ damageSource, hurtEntity }) => { if (damageSource?.damagingEntity?.id !== hurtEntity?.id) strike(damageSource?.damagingEntity) })
onJutsu((player, item, phase) => { if (item === "mk_kamui" && phase === "start") strike(player) })

// O corpo escondido fica salvo: quem saiu do mundo sumido volta inteiro (jutsus/selfKamui.js limpa a mesma propriedade)
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    armed.delete(player.id)
    veiled.delete(player.id)
    if (player.getProperty(WAITING)) player.setProperty(WAITING, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    armed.delete(playerId)
    veiled.delete(playerId)
})
