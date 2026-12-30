import * as mc from "@minecraft/server"
import { addLifeSource } from "./lifeShare.js"

// O que o Mokuton cria e os outros podem derrubar (dragão e árvores). A vida no jogo é enorme de propósito:
// quem conta é este arquivo, que ignora os golpes do dono e deixa a resistência ser mudada no balance.js.
const pieces = new Map() // id da entidade -> { owner, life, onHit }

export function trackWood(entity, player, life, onHit) {
    pieces.set(entity.id, { owner: player.id, life, max: life, onHit })
}
export const forgetWood = id => pieces.delete(id)
export const isOwnWood = (entity, player) => pieces.get(entity.id)?.owner === player.id
export const isBroken = entity => !entity.isValid() || (pieces.get(entity.id)?.life ?? 0) <= 0

addLifeSource(entity => {
    const piece = pieces.get(entity.id)
    return piece && {
        current: piece.life, max: piece.max,
        hurt(damage) {
            piece.life -= damage
            piece.onHit?.()
        },
    }
})

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
    const piece = pieces.get(hurtEntity.id)
    if (!piece || damageSource.damagingEntity?.id === piece.owner) return
    piece.life -= damage
    piece.onHit?.()
}, { entityTypes: ["fox:dragao_madeira", "fox:arvore_flor"] })
