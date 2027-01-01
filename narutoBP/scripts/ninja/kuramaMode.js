import * as mc from "@minecraft/server"
import { shakeCamera, sound, up } from "../jutsus/elements/base.js"
import { KURAMA_MODE } from "./config.js"
import { tune } from "./loadBalance.js"
import { setRising } from "./rising.js"

// A entrada no modo Kurama: o chakra dourado sobe do chão em volta dele, se fecha no corpo e acende.
// O corpo, as marcas e o fogo do modo são desenhados no resource pack (textures/modos/kurama); os números da forma estão no balance.js.
// As partículas dk_ estão em particles/mantos
const ENTRANCE = { ticks: 24 } // até o corpo acender
tune(["modes", "Kurama Mode"], { transformation_seconds: [ENTRANCE, "ticks", { min: 0.2, max: 10, x: 20 }] })
// needed: 1 = é preciso vencer a Kurama no portão do selo para ter o modo (kuramaTrial.js); 0 = basta ter ela selada
const UNLOCK = { needed: 1 }
tune(["modes", "Kurama Mode"], { must_beat_kurama_at_the_gate: [UNLOCK, "needed", { max: 1, integer: true }] })
const WON = "fox:modo_kurama" // gravado no jogador: nem morrer, nem perder a Kurama tira
export const wonKuramaMode = player => player.getDynamicProperty(WON) === true
export const winKuramaMode = player => player.setDynamicProperty(WON, true)
export const hasKuramaMode = player => UNLOCK.needed < 1 || wonKuramaMode(player)
const FADING = 24 // ticks de fogo que ainda sobe depois disso

/** Uma partícula dk_ (particles/mantos, no resource pack) com as variáveis dela */
export function fx(dim, name, pos, values) {
    const vars = new mc.MolangVariableMap()
    for (const key in values) vars.setFloat(`variable.${key}`, values[key])
    try { dim.spawnParticle(`fox:dk_${name}`, pos, vars) } catch { } // chunk não carregado
}
// fitas de chakra que giram em volta do corpo; p: 0 no começo, 1 quando já se fecharam nele
function swirl(dim, pos, p) {
    const radius = 1.7 - 0.8 * p
    fx(dim, "fita", up(pos, 1), { num: 5 + 9 * p, raio: radius, raio2: radius * 0.6, baixo: -0.9, teto: -0.5 + 1.5 * p, chao: -0.9, sobe: 0.9, giro: 260 + 260 * p, tam: 0.2, vida: 0.5 })
}

/** wear: veste a forma, no tick em que o corpo acende */
export function awakenKurama(player, wear) {
    const { id } = player
    let tick = 0, lit = false
    setRising(id, true)
    const interval = mc.system.runInterval(() => {
        try {
            if (step()) return
        } catch (error) {
            console.warn(`[kuramaMode] ${error}`)
        }
        mc.system.clearRun(interval)
        if (!lit) setRising(id, false)
    })

    // false quando acabou, ou se ele morreu, saiu ou destransformou no meio
    function step() {
        if (!player.isValid() || player.getComponent("minecraft:health").currentValue <= 0) return false
        const { dimension: dim, location: pos } = player, mode = player.getProperty("fox:modes"), total = Math.round(ENTRANCE.ticks), t = tick++
        if (t < total) {
            if (mode !== "none") return false
            const p = t / total
            if (t === 0) {
                fx(dim, "onda", up(pos, 0.1), { raio: 2.6, vida: 0.5 })
                sound(dim, "fire.ignite", pos, 1.5, 0.7)
                sound(dim, "beacon.activate", pos, 1.5, 1.3)
            }
            if (t % 2 === 0) swirl(dim, pos, p)
            if (t % 3 === 0) fx(dim, "surto", pos, { num: 4 + 8 * p, raio: 0.9 - 0.3 * p, tam: 0.16 + 0.12 * p, vel: 1.5 + 2.5 * p, fora: 0.15 })
            if (t % 5 === 0) fx(dim, "brasa", pos, { num: 5, raio: 1.6, alto: 1.5 })
            return true
        }
        if (t === total) {
            wear()
            lit = true
            setRising(id, false)
            fx(dim, "clarao", up(pos, 1.1), { tam: 2.4, vida: 0.35 })
            fx(dim, "onda", up(pos, 0.15), { raio: 6, vida: 0.6 })
            fx(dim, "onda", up(pos, 1.1), { raio: 3.5, vida: 0.45 })
            fx(dim, "surto", pos, { num: 22, raio: 0.7, tam: 0.32, vel: 5, fora: 0.5 })
            fx(dim, "fita", up(pos, 1), { num: 24, raio: 0.9, raio2: 2.4, baixo: -0.5, teto: 1, chao: -0.9, sobe: 1.4, giro: 320, tam: 0.24, vida: 0.5 })
            fx(dim, "brasa", pos, { num: 26, raio: 2.5, alto: 2.5 })
            sound(dim, "beacon.power", pos, 2, 1.1)
            sound(dim, "mob.blaze.shoot", pos, 1.5, 0.6)
            sound(dim, "mob.enderdragon.flap", pos, 2, 0.8)
            shakeCamera(player, 0.6, 0.5)
            return true
        }
        const after = t - total
        if (after > 3 && mode !== KURAMA_MODE) return false
        if (after % 4 === 0) fx(dim, "surto", pos, { num: 7 - after / 5, raio: 0.7, tam: 0.22, vel: 2.6, fora: 0.3 })
        return after < FADING
    }
}
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => setRising(playerId, false))
