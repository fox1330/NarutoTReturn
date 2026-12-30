import * as mc from "@minecraft/server"
import { groundAt, up, effect, sound } from "./base.js"

// Splash da água ao bater em algo. No chão, sobe uma coroa de lâminas de água, que cai de volta e deixa uma poça de espuma.
// Tudo nasce no ponto do impacto e sobe: nada cai do alto. tam é o tamanho, em blocos.
export function splash(dim, pos, scaleSize) {
    const strong = scaleSize > 2, y = groundAt(dim, pos, 2, 2 + scaleSize)
    sound(dim, "random.splash", pos, Math.min(4, 1.5 + scaleSize * 0.6), 1.05 - Math.min(0.5, scaleSize * 0.14))
    if (y === undefined) { // no ar ou em uma parede alta: estoura para todos os lados
        effect(dim, "fox:da_gotas", pos, Math.min(3, scaleSize * 1.2))
        effect(dim, "fox:da_espuma", pos, scaleSize)
        effect(dim, "fox:da_coroa", pos, Math.min(2, scaleSize * 0.7))
        return
    }
    const ground = { ...pos, y: y + 0.08 }
    effect(dim, "fox:da_lamina", ground, scaleSize)
    effect(dim, "fox:da_coroa", ground, Math.min(3, scaleSize * 0.9))
    effect(dim, "fox:da_poca", ground, scaleSize)
    effect(dim, "fox:da_nevoa", up(ground, 0.2), scaleSize * 0.8)
    const afterLoad = (ticks, action) => mc.system.runTimeout(action, ticks)
    if (!strong) return
    effect(dim, "fox:da_coluna", ground, scaleSize)
    effect(dim, "fox:da_espuma", up(ground, scaleSize * 0.5), scaleSize * 0.8)
    effect(dim, "fox:da_jato", ground, Math.min(3, scaleSize))
    // a coroa se abre em ondas menores, e a coluna do meio sobe por último
    afterLoad(3, () => effect(dim, "fox:da_lamina", ground, scaleSize * 1.25))
    afterLoad(5, () => {
        effect(dim, "fox:da_coroa", ground, Math.min(3, scaleSize * 0.7))
        effect(dim, "fox:da_nevoa", up(ground, 0.3), scaleSize * 1.1)
    })
    afterLoad(8, () => {
        effect(dim, "fox:da_coluna", ground, scaleSize * 0.75)
        effect(dim, "fox:da_poca", ground, scaleSize * 1.35)
    })
    afterLoad(16, () => {
        effect(dim, "fox:da_lamina", ground, scaleSize * 0.55) // o que subiu volta e bate de novo
        effect(dim, "fox:da_poca", ground, scaleSize * 0.9)
        sound(dim, "random.splash", ground, 2, 0.8)
    })
    afterLoad(26, () => effect(dim, "fox:da_poca", ground, scaleSize * 1.1))
}
