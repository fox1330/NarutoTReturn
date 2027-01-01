import * as mc from "@minecraft/server"

// Dano que é uma parte da vida atual do alvo, ou um valor fixo: armadura, resistência, atributos e olhos não mudam nada.
// O Susanoo Perfeito e as peças do Mokuton contam a própria vida nos arquivos deles, e se registram aqui.
const sources = []
/** find(entity): devolve { current, max, hurt(damage) } se a vida desta entidade é contada por fora do jogo */
export const addLifeSource = find => sources.push(find)

const healthOf = entity => entity.getComponent("minecraft:health")
const ownSource = target => {
    for (const find of sources) {
        const source = find(target)
        if (source) return source
    }
}
export const currentLife = target => ownSource(target)?.current ?? healthOf(target)?.currentValue ?? 0
export const maxLife = target => ownSource(target)?.max ?? healthOf(target)?.effectiveMax ?? 0
export const lifeFraction = target => {
    const health = healthOf(target)
    return health ? health.currentValue / (health.effectiveMax || 1) : 1
}

const untouchable = target => target instanceof mc.Player && [mc.GameMode.creative, mc.GameMode.spectator].includes(target.getGameMode())

export const takeLifeShare = (player, target, percent) => takeLife(player, target, currentLife(target) * Math.min(100, percent) / 100)

/** Tira exatamente esse tanto de vida, sem armadura nem resistência */
export function takeLife(player, target, damage) {
    const life = currentLife(target)
    if (damage <= 0 || untouchable(target)) return
    const source = ownSource(target)
    if (source) return source.hurt(damage)
    try { target.applyDamage(damage, { cause: mc.EntityDamageCause.override, damagingEntity: player }) } catch { }
    // o golpe acima dá a reação e o crédito a quem usou. Se a resistência ou um golpe recente o diminuíram,
    // no tick seguinte a vida desce até o valor certo, e nunca além dele
    const left = life - damage
    mc.system.run(() => {
        if (!target.isValid()) return
        const health = healthOf(target)
        if (!health || health.currentValue <= left) return
        if (left > 0) health.setCurrentValue(left)
        else target.kill()
    })
}
