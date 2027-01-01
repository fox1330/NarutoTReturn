import * as mc from "@minecraft/server"
import { FORM_JUTSUS, JUTSUS } from "./config.js"

// Caminho Preta (jutsus/rinnegan.js): quem está absorvendo anula os jutsus que chegam perto e fica com o chakra deles.
// Cada jutsu é cortado onde ele roda: os de register() em jutsus/elements/base.js, o dragão de água, a bijuudama e o
// amaterasu nos arquivos deles. O dano que sobrar, de qualquer origem, para em absorbHit (ninja/combat.js e boss/common.js).
// Os que não são chakra lançado no alvo não dá para absorver: eles acertam quem está com o Preta como qualquer outro.
const UNABSORBABLE = new Set(["rin_chibaku", "rin_tengai", "rin_shinra", "rin_naraka", "rin_bastoes", "chaleira_selamento", "chaleira_shukaku", "kongou_fuusa", "manto6_liberacao", "sh_genjutsu", "shukaku_hoko", "shukaku_neiri", "shukaku_garra"])
export const canAbsorb = jutsu => !UNABSORBABLE.has(jutsu)

const active = new Map() // id do jogador -> { player, radius, onAbsorb, taken }

/** onAbsorb(jutsu, spent, pos, owner): spent é o chakra que o jutsu custou, ou undefined se ele não tem custo */
export function startAbsorbing(player, radius, onAbsorb) {
    active.set(player.id, { player, radius, onAbsorb, taken: new Set() })
}
export const stopAbsorbing = player => active.delete(player.id)
export const isAbsorbing = entity => active.has(entity.id)

// Cada uso de um jutsu dá chakra uma vez só, mesmo com muitos acertos
function take(state, key, jutsu, spent, pos, owner) {
    if (state.taken.has(key)) return
    state.taken.add(key)
    state.onAbsorb(jutsu, spent, pos, owner)
}

/** Quem está absorvendo perto do ponto, sem contar o dono do jutsu. margin: tamanho do jutsu */
export function absorberNear(dim, pos, ownerId, margin = 0) {
    if (!active.size) return // é chamado a cada efeito: quase sempre não há ninguém
    for (const state of active.values()) {
        const { player, radius } = state
        if (player.id === ownerId || !player.isValid() || player.dimension.id !== dim.id) continue
        const { x, y, z } = player.location
        if (Math.hypot(pos.x - x, pos.y - y - 1, pos.z - z) <= radius + margin) return player
    }
}

const costs = new Map() // item -> o jutsu, para saber o custo atual dele
export const rememberCost = jutsu => costs.set(jutsu.item, jutsu)
export const hitKey = (owner, jutsu) => `${owner?.id} ${jutsu}`

/** key: o objeto que identifica este uso do jutsu */
export function absorb(player, key, jutsu, spent, pos, owner) {
    const state = active.get(player.id)
    if (!state) return
    take(state, key, jutsu, spent, pos, owner)
    state.taken.add(hitKey(owner, jutsu)) // um golpe atrasado deste mesmo uso não conta de novo
}

/** true se o alvo está absorvendo: o golpe não faz nada, e o chakra é dele */
export function absorbHit(target, jutsu, owner) {
    const state = active.get(target.id)
    if (!state || !canAbsorb(jutsu) || owner?.id === target.id) return false
    const from = owner?.isValid() ? { ...owner.location, y: owner.location.y + 1 } : target.location
    take(state, hitKey(owner, jutsu), jutsu, costs.get(jutsu)?.cost, from, owner)
    return true
}

export const jutsuInfo = id => [...JUTSUS, ...FORM_JUTSUS].find(jutsu => jutsu.id === id)

mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => active.delete(playerId))
