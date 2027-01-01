import * as mc from "@minecraft/server"

// Os corvos dos genjutsus: partículas (particles/genjutsu, no resource pack), sempre com penas soltas junto
//   scatterCrows: explodem do corpo para todos os lados; gatherCrows: o contrário, um pouco antes de o corpo aparecer
//   circleCrows: rodeiam alguém até stopCircle; flyOver: voam alto em volta de um ponto, no mundo da ilusão
function spawn(dimension, name, { x, y, z }, size) {
    try {
        if (size === undefined) return dimension.spawnParticle(name, { x, y, z })
        const vars = new mc.MolangVariableMap()
        vars.setFloat("variable.tam", size)
        dimension.spawnParticle(name, { x, y, z }, vars)
    } catch { } // lugar não carregado; é só visual
}
const middle = ({ x, y, z }) => ({ x, y: y + 1, z })

export const feathers = (dimension, feet) => spawn(dimension, "fox:co_penas", middle(feet))
export function scatterCrows(dimension, feet) {
    spawn(dimension, "fox:co_corvos", middle(feet))
    feathers(dimension, feet)
}
export const gatherCrows = (dimension, feet) => spawn(dimension, "fox:co_corvos_volta", middle(feet))
export const flyOver = (dimension, spot) => spawn(dimension, "fox:co_corvos_ceu", spot)

const circles = new Set() // { dimension, feet, size }
/** size: 1 para alguém do tamanho de um jogador. O que ela devolve serve para parar */
export function circleCrows(dimension, { x, y, z }, size = 1) {
    const circle = { dimension, feet: { x, y, z }, size }
    circles.add(circle)
    return circle
}
export const stopCircle = circle => circles.delete(circle)
mc.system.runInterval(() => {
    for (const { dimension, feet, size } of circles) spawn(dimension, "fox:co_corvos_roda", feet, size)
}, 6)
