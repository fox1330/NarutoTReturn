import * as mc from "@minecraft/server"
import { groundAt, up, effect, sound } from "./elements/base.js"

// Explosão da bijudama, usada pela do jogador e pelas do Shukaku: uma esfera de luz que nasce roxa e termina amarela, crescendo por igual para todos
// os lados, com ondas de choque no ar e no chão. Só efeito: o dano é de quem chama.
export function explodeBijuudama(dim, pos, radius) {
    const big = radius > 9, y = groundAt(dim, pos, 3, radius * 0.6)
    const ground = y === undefined ? undefined : { ...pos, y: y + 0.2 }
    const center = ground ? up(ground, radius * 0.3) : pos

    for (const name of ["aura", "clarao", "casca", "esfera", "nucleo_roxo", "fagulha", "bolha_roxa"]) effect(dim, `fox:ex_${name}`, center, radius)
    effect(dim, "fox:ex_onda_roxa", ground ?? center, radius)
    if (ground) {
        effect(dim, "fox:ex_poeira", ground, radius)
        effect(dim, "fox:bj_pedras", ground, radius)
    }
    sound(dim, "random.explode", pos, 6, 0.5)
    sound(dim, "ambient.weather.thunder", pos, 6, 0.6)
    if (big) sound(dim, "mob.warden.sonic_boom", pos, 6, 0.4)
    try { dim.runCommand(`execute positioned ${pos.x.toFixed(1)} ${pos.y.toFixed(1)} ${pos.z.toFixed(1)} run camerashake add @a[r=${big ? 90 : 45}] ${big ? 3 : 1.4} ${big ? 1.8 : 0.7} positional`) } catch { }
    // o clarão toma a tela de quem está perto
    try {
        for (const p of dim.getPlayers({ location: pos, maxDistance: radius * 2.5 })) {
            p.camera.fade({ fadeColor: { red: 0.86, green: 0.72, blue: 1 }, fadeTime: { fadeInTime: 0, holdTime: big ? 0.12 : 0.03, fadeOutTime: big ? 0.8 : 0.3 } })
        }
    } catch { }

    // a esfera continua acesa no mesmo lugar, soltando mais ondas, e se desfaz em fumaça e brasas
    const afterLoad = (ticks, action) => mc.system.runTimeout(action, ticks), ended = big ? 34 : 14, turned = big ? 13 : 6 // turned: tick em que o roxo dá lugar ao amarelo
    for (let t = 2; t <= ended; t += 4) afterLoad(t, () => {
        effect(dim, t < turned ? "fox:ex_halo_roxo" : "fox:ex_halo", center, radius)
        if (t < ended * 0.7) effect(dim, t < turned ? "fox:ex_nucleo_roxo" : "fox:ex_nucleo", center, radius)
    })
    afterLoad(5, () => {
        effect(dim, "fox:ex_bolha_roxa", center, radius * 0.8)
        effect(dim, "fox:ex_onda_roxa", ground ?? center, radius * 0.75)
        effect(dim, "fox:ex_brasa", center, radius)
    })
    if (big) {
        afterLoad(turned, () => {
            effect(dim, "fox:ex_casca_sol", center, radius)
            effect(dim, "fox:ex_esfera_sol", center, radius)
            effect(dim, "fox:ex_bolha", center, radius)
        })
        afterLoad(turned + 2, () => {
            effect(dim, "fox:ex_onda", ground ?? center, radius)
            sound(dim, "random.explode", pos, 4, 0.4)
        })
    }
    afterLoad(Math.round(ended * 0.8), () => effect(dim, "fox:ex_fumaca", center, radius))
}
