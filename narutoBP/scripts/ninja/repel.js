// Ondas que repelem tudo, inclusive jutsus (a de areia, em jutsus/elements/sandWave.js).
// Cada jutsu pergunta por aqui se uma onda chegou nele: os que voam em linha reta mudam de direção, para longe do centro dela,
// e os outros se desfazem. Quem os corta é projectileJutsu e checkAbsorb (jutsus/elements/base.js), boss/common.js, o dragão de água e a bijuudama.
const waves = new Set()

/** Abre uma onda. radius cresce nas mãos de quem a criou, que também precisa fechá-la. owner: id de quem usou */
export function openWave(dim, center, owner) {
    const wave = { dim: dim.id, center, owner, radius: 0 }
    waves.add(wave)
    return wave
}
export const closeWave = wave => waves.delete(wave)

/** A onda de outra pessoa que já passou por este ponto, ou undefined. margin: tamanho do que está ali */
export function waveAt(dim, pos, ownerId, margin = 0) {
    if (!waves.size) return // é chamado a cada efeito: quase sempre não há nenhuma
    for (const wave of waves) {
        const { center: { x, y, z }, radius } = wave
        if (wave.owner !== ownerId && wave.dim === dim.id && Math.hypot(pos.x - x, pos.y - y, pos.z - z) <= radius + margin) return wave
    }
}

/** A direção para longe do centro da onda, um pouco para cima */
export function awayFromWave({ center }, pos) {
    const x = pos.x - center.x, z = pos.z - center.z, flat = Math.hypot(x, z) || 1
    const y = Math.min(1, Math.max(0.35, (pos.y - center.y) / flat)), size = Math.hypot(1, y)
    return { x: x / flat / size, y: y / size, z: z / flat / size }
}
