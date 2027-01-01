import * as mc from "@minecraft/server"

// Quem está protegido por um domo ou pelo escudo de areia: nenhum golpe fere, mas cada um avisa quem criou o escudo.
// Os jutsus passam por blockHit (ninja/combat.js e boss/shukaku.js). O resto do jogo é barrado pelo damage_sensor do
// entities/jogador/player.json, com a propriedade fox:protegido, e avisa por fox:golpe_bloqueado.
const PROPERTY = "fox:protegido"
const active = new Map() // id do jogador -> { onHit, readyAt, open }

export const isShielded = entity => active.has(entity.id)

/** onHit(damage, attacker): damage é 0 e não há attacker quando o golpe veio do próprio jogo, que não diz quanto ia tirar nem de quem é */
export function raiseShield(player, onHit) {
    active.set(player.id, { onHit, readyAt: 0 })
    player.setProperty(PROPERTY, true)
}

/** onHit (opcional): só abaixa se o escudo ainda for o que foi erguido com ele */
export function lowerShield(player, onHit) {
    if (onHit && active.get(player.id)?.onHit !== onHit) return
    if (!active.delete(player.id)) return
    if (player.isValid()) player.setProperty(PROPERTY, false)
}

/** true se o golpe parou no escudo */
export function blockHit(target, damage, attacker) {
    const shield = active.get(target.id)
    if (!shield || shield.open) return false
    shield.onHit(damage, attacker)
    return true
}

/** Um golpe que atravessa o escudo: ele fica aberto só nesse instante, e continua de pé depois. strike() dá o golpe */
export function pierceShield(target, strike) {
    const shield = active.get(target.id)
    if (!shield) return strike()
    shield.open = true
    target.setProperty(PROPERTY, false)
    mc.system.runTimeout(() => { if (target.isValid()) strike() }, 2) // a propriedade só vale no tick seguinte
    mc.system.runTimeout(() => {
        shield.open = false
        if (target.isValid() && active.get(target.id) === shield) target.setProperty(PROPERTY, true)
    }, 4)
}

mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const shield = id === "fox:golpe_bloqueado" && sourceEntity && active.get(sourceEntity.id)
    if (!shield || shield.open || mc.system.currentTick < shield.readyAt) return
    shield.readyAt = mc.system.currentTick + 10 // fogo e multidões acertam a cada tick
    shield.onHit(0)
})

// A propriedade fica salva: quem saiu do mundo dentro do domo voltaria sem levar dano
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    active.delete(player.id)
    if (player.getProperty(PROPERTY)) player.setProperty(PROPERTY, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => active.delete(playerId))
