import * as mc from "@minecraft/server"
import { up, distanceBetween, effect, shove, hurt, normalize, sound, addVec, shakeCamera } from "./elements/base.js"
import { lockMovement } from "../ninja/inputLock.js"
import { tuneJutsu } from "../ninja/loadBalance.js"

// Rasengan contra chidori: quando um jogador acerta o outro com os dois ativos, as energias se prensam por um
// instante e estouram numa onda branca, que fere e lança os dois para longe.
const CLASH = { damage: 4, strength: 9, height: 0.8, pressTicks: 11, radius: 7 }
tuneJutsu("clash", { damage: [CLASH, "damage"], knockback: [CLASH, "strength", { max: 30 }] }, "Rasengan vs Chidori", "other")

export const RASENGAN = { damage: 7, cooldown: 20 } // recarga igual à do items/jutsus/rasengan.json
tuneJutsu("rasengan", { cooldown_seconds: [RASENGAN, "cooldown", { max: 3600 }], damage: [RASENGAN, "damage"] }, "Rasengan", "other")
const clashing = new Set() // ids de quem está preso num choque

const attackOf = who => who instanceof mc.Player ? who.getProperty("fox:attacks") : undefined

/** Chamado a cada golpe. true: é um choque, e o golpe comum não deve acontecer */
export function clash(a, b) {
    if (clashing.has(a.id) || clashing.has(b.id)) return true
    const attacks = [attackOf(a), attackOf(b)]
    if (!attacks.includes("rasengan") || !attacks.includes("garra")) return false
    clashing.add(a.id).add(b.id)
    press(a, b)
    return true
}

function press(a, b) {
    const { dimension: dim } = a, ids = [a.id, b.id]
    let t = 0
    const interval = mc.system.runInterval(() => {
        try {
            const bothNear = a.isValid() && b.isValid() && a.dimension.id === b.dimension.id && distanceBetween(a.location, b.location) < 8
            if (bothNear && t < CLASH.pressTicks) return spark(dim, middle(a, b), a, b, t++)
            mc.system.clearRun(interval)
            // as propriedades só mudam no tick seguinte: até lá, outro golpe ainda pareceria um choque novo
            mc.system.runTimeout(() => { for (const id of ids) clashing.delete(id) }, 3)
            for (const who of [a, b]) if (who.isValid()) spend(who)
            if (bothNear) burst(dim, a, b)
        } catch (error) {
            console.warn(`[clash] ${error}`)
            mc.system.clearRun(interval)
            for (const id of ids) clashing.delete(id)
        }
    })
}

const middle = (a, b) => up(addVec(a.location, addVec(b.location, a.location, -1), 0.5), 1.1)

function spark(dim, center, a, b, t) {
    const p = t / CLASH.pressTicks
    if (t % 5 === 0) for (const who of [a, b]) lockMovement(who, 8)
    effect(dim, "fox:ch_nucleo", center, 0.6 + p * 1.6)
    effect(dim, "fox:ra_arco", center, 0.7 + p)
    if (t % 3 === 0) {
        effect(dim, "fox:ch_risco", center, 0.8 + p)
        sound(dim, "random.fizz", center, 1.5, 1 + p)
    }
    if (t === 0) {
        sound(dim, "item.trident.thunder", center, 2, 1.5)
        shakeCamera(a, 0.6, 0.6)
    }
}

// Tira o jutsu da mão; o chidori começa a própria recarga quando percebe que foi gasto
function spend(who) {
    if (who.getProperty("fox:attacks") === "rasengan") who.startItemCooldown("rasengan", Math.round(RASENGAN.cooldown * 20))
    who.setProperty("fox:attacks", "none")
}

function burst(dim, a, b) {
    const center = middle(a, b), ground = up(center, -0.95)
    for (const name of ["clarao", "aura", "bolha", "risco"]) effect(dim, `fox:ch_${name}`, center, CLASH.radius)
    effect(dim, "fox:ch_onda", ground, CLASH.radius)
    effect(dim, "fox:ex_poeira", ground, CLASH.radius * 0.5)
    mc.system.runTimeout(() => {
        effect(dim, "fox:ch_onda", ground, CLASH.radius * 0.8)
        effect(dim, "fox:ch_bolha", center, CLASH.radius * 0.8)
    }, 4)
    sound(dim, "random.explode", center, 4, 0.8)
    sound(dim, "mob.warden.sonic_boom", center, 3, 1.1)
    sound(dim, "ambient.weather.lightning.impact", center, 3, 1)
    shakeCamera(a, 2.2, 0.8)

    // direções opostas; um em cima do outro, usa para onde o primeiro olha
    const d = addVec(b.location, a.location, -1), look = a.getViewDirection()
    const heading = normalize(Math.hypot(d.x, d.z) > 0.05 ? { ...d, y: 0 } : { x: look.x, y: 0, z: look.z || 0.01 })
    hurt(a, b, CLASH.damage, "clash")
    hurt(b, a, CLASH.damage, "clash")
    shove(b, heading, CLASH.strength, CLASH.height)
    shove(a, { x: -heading.x, y: 0, z: -heading.z }, CLASH.strength, CLASH.height)
    for (const who of [a, b]) try {
        who.camera.fade({ fadeColor: { red: 1, green: 1, blue: 1 }, fadeTime: { fadeInTime: 0, holdTime: 0.08, fadeOutTime: 0.5 } })
    } catch { }
}
