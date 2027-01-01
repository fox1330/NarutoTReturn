import * as mc from "@minecraft/server"
import { addVec, canHurt, effect, groundAt, hurt, shakeCamera, shove, sound, targetsIn, up } from "../jutsus/elements/base.js"
import { devastate, throwDebris } from "../jutsus/destruction.js"
import { lockMovement } from "./inputLock.js"
import { tune } from "./loadBalance.js"

// O que se vê na transformação dos mantos 4 a 7 (transformation.js diz quando cada parte começa).
// Carga: o chakra ferve no corpo, racha o chão, levanta pedras e sobe do chão girando até se fechar numa esfera em volta dele.
// Estouro: a esfera comprime e se abre num raio de chakra que vai até o céu. Nos mantos 6 e 7 vem a liberação: um domo varre tudo em volta e abre uma cratera.
// Tudo é feito de partículas mt_ (particles/mantos). mt_tufo e mt_fita correm pela casca de uma esfera; mt_jato sobe num raio.

const POWER = { kc_cloak4: 1, kc_cloak5: 1.25, kc_cloak6: 1.6, kc_cloak7: 1.75 } // tamanho dos efeitos em cada manto
const PUSH = { kc_cloak4: 4, kc_cloak5: 5 } // força da onda do estouro
for (const [cloak, name] of [["kc_cloak4", "Kc_cloak 4"], ["kc_cloak5", "Kc_cloak 5"]]) tune(["modes", name], { transformation_knockback: [PUSH, cloak, { max: 30 }] })
// A liberação dos mantos 6 e 7. damage: no centro; na borda chega a 60% dele. breaks e crater: se abre uma cratera, e a profundidade dela
const RELEASE = {
    kc_cloak6: { damage: 25, radius: 16, knockback: 6, breaks: 1, crater: 4, camera: 1, sky: 1 },
    kc_cloak7: { damage: 32, radius: 18, knockback: 7, breaks: 1, crater: 5, camera: 1, sky: 1 },
}
for (const cloak in RELEASE) tune(["modes", `Kc_cloak ${cloak.at(-1)}`], {
    release_damage: [RELEASE[cloak], "damage"],
    release_radius: [RELEASE[cloak], "radius", { min: 4, max: 48 }],
    release_knockback: [RELEASE[cloak], "knockback", { max: 30 }],
    release_breaks_blocks: [RELEASE[cloak], "breaks", { max: 1, integer: true }],
    release_crater_depth: [RELEASE[cloak], "crater", { max: 20 }],
    release_outside_camera: [RELEASE[cloak], "camera", { max: 1, integer: true }],
    release_red_sky: [RELEASE[cloak], "sky", { max: 1, integer: true }],
})
// O raio que sobe no estouro. ticks: até quando ele é alimentado; depois se solta do chão e vai embora
const BEAM = {
    kc_cloak4: { height: 26, radius: 0.95, ticks: 24 },
    kc_cloak5: { height: 32, radius: 1.2, ticks: 30 },
    kc_cloak6: { height: 54, radius: 2.1, ticks: 52 },
    kc_cloak7: { height: 60, radius: 2.4, ticks: 56 },
}
const SPHERE = 3 // raio da esfera no manto 4, em blocos

const BURST = 60, RELEASING = 104 // ticks depois do estouro: nos mantos 4 e 5, e no 6
const SWEEP = 15 // ticks que o domo leva para chegar ao tamanho inteiro
const HELD = 74 // na liberação, ele fica no lugar até aqui
const WHOLE_WORLD = new Set(["overworld", "nether", "the_end"].map(id => `minecraft:${id}`)) // nas dimensões do addon nada quebra
const smooth = part => { const p = Math.min(1, Math.max(0, part)); return p * p * (3 - 2 * p) }
const random = (a, b) => a + Math.random() * (b - a)
const around = (pos, angle, radius) => ({ x: pos.x + Math.cos(angle) * radius, y: pos.y, z: pos.z + Math.sin(angle) * radius })

function fx(dim, name, pos, values) {
    const vars = new mc.MolangVariableMap()
    for (const key in values) vars.setFloat(`variable.${key}`, values[key])
    try { dim.spawnParticle(`fox:mt_${name}`, pos, vars) } catch { } // chunk não carregado
}
const onGround = (dim, pos, above = 4, below = 9) => ({ ...pos, y: groundAt(dim, pos, above, below) ?? pos.y })
function crack(dim, pos, size) {
    const look = { x: Math.floor(Math.random() * 4) * 90, y: Math.floor(Math.random() * 2), z: 0 }, spot = onGround(dim, pos, 2, 4)
    effect(dim, "fox:ma_fenda", up(spot, 0.05 + Math.random() * 0.04), size, look)
    effect(dim, "fox:ma_fenda_luz", up(spot, 0.1), size, look)
}
function shock(dim, pos, radius, seconds, height = 0.25) {
    fx(dim, "onda", up(pos, height), { raio: radius, vida: seconds })
}

// Chakra que corre pela casca de uma esfera. amount: quanto da casca é alimentado; radius vira end enquanto as partículas vivem.
// body: quanto do miolo escuro acompanha as correntes. low e top: de que altura até que altura ela existe (-1 embaixo, 1 no topo); rise: quantos blocos ela ganha de altura ao se desfazer
function shell(dim, center, { amount, radius, end = radius, low = -0.35, top = 1, floor = -radius, spin, rise = 0, size, seconds, light = 1, body = 1 }) {
    const shape = { raio: radius, raio2: end, baixo: low, teto: top, chao: floor, sobe: rise, luz: light }
    fx(dim, "tufo", center, { ...shape, num: 38 * amount * body, giro: spin, tam: size, vida: seconds })
    fx(dim, "fita", center, { ...shape, num: 24 * amount, giro: spin * 1.35, tam: size * 1.1, vida: seconds * 0.9 })
}
// Um passo do raio, t ticks depois do estouro
function beam(dim, pos, { height, radius, ticks }, t, from = 0) {
    const leaving = Math.max(0, (t - ticks) / 12)
    if (t % 2 || leaving >= 1) return
    const wide = radius * (1 + 0.9 * Math.exp(-t / 4)) * (1 - leaving * 0.75)
    const shape = { raio: wide, piso: Math.max(from, height * leaving * 0.8), alto: height * Math.min(1, (t + 3) / 9), topo: height, vel: height * 0.65, vida: 0.5, fase: t * 16 }
    fx(dim, "jato", pos, { ...shape, num: 34 * (1 - leaving * 0.6), tam: 0.6 + radius * 0.65 })
    fx(dim, "jato_luz", pos, { ...shape, num: 6, tam: 0.8 + radius * 0.8 })
}

//-----------------CÉU VERMELHO------------------------//
const FOG = "fox_manto6", SEEN_FROM = 72
function clearSky(players) {
    for (const player of players) if (player.isValid()) try { player.runCommand(`fog @s remove ${FOG}`) } catch { }
    players.clear()
}
function paintSky(dim, center, players) {
    for (const player of dim.getPlayers({ location: center, maxDistance: SEEN_FROM })) {
        if (players.has(player)) continue
        players.add(player)
        try { player.runCommand(`fog @s push fox:nevoa_manto6 ${FOG}`) } catch { }
    }
}
// a névoa fica salva no jogador: quem saiu no meio entra sem ela
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => clearSky(new Set([player])))

//-----------------CÂMERA------------------------//
// De longe, no lado em que houver mais espaço livre até ele
function wideView(player, reach) {
    const { dimension: dim, location } = player, center = up(location, 3), yaw = player.getRotation().y
    let best = { free: 0 }
    for (const turn of [28, -28, 70, -70, 120, -120, 165]) {
        const angle = (yaw + turn) * Math.PI / 180, size = Math.hypot(1, 0.34), dir = { x: -Math.sin(angle) / size, y: 0.34 / size, z: Math.cos(angle) / size }
        const wall = dim.getBlockFromRay(center, dir, { maxDistance: reach + 1, includePassableBlocks: false })?.block.location
        const free = wall ? Math.hypot(wall.x + 0.5 - center.x, wall.y + 0.5 - center.y, wall.z + 0.5 - center.z) - 1.5 : reach
        if (free > best.free + 1) best = { free, dir }
        if (free >= reach) break
    }
    if (best.free < 6) return // apertado demais: continua nos olhos dele
    return { location: addVec(center, best.dir, best.free), facingLocation: up(location, reach * 0.2), easeOptions: { easeTime: 0.6, easeType: mc.EasingType.InOutSine } }
}

//-----------------TRANSFORMAÇÃO------------------------//
/** O chakra que salta do corpo ao subir entre os mantos 1 a 3 */
export function surge(player) {
    const { dimension: dim, location: pos } = player
    fx(dim, "surto", pos, { num: 16, raio: 0.75, tam: 0.3, vel: 3.4, fora: 0.35 })
    fx(dim, "surto", up(pos, 0.6), { num: 10, raio: 0.5, tam: 0.24, vel: 2.6, fora: 0.6 })
    shock(dim, pos, 3.5, 0.45)
    sound(dim, "fire.ignite", pos, 1.5, 0.6)
    sound(dim, "mob.enderdragon.flap", pos, 1.5, 0.8)
}
/**
 * Os efeitos de uma transformação. Quem chama dá um passo por tick:
 *   charge(t, total) enquanto carrega, burst() no tick em que o manto troca, after(t) depois, até devolver false.
 *   stop() desfaz tudo o que ainda estiver ligado; pode ser chamado a qualquer momento, e de novo.
 */
export function cloakEffects(player, cloak) {
    const force = POWER[cloak], release = RELEASE[cloak], sky = new Set() // release: só nos mantos 6 e 7
    const sphere = SPHERE * (1 + (force - 1) * 0.35)
    let outside = false, crater

    function lookFromOutside(reach) {
        const view = release.camera > 0 && wideView(player, reach)
        if (!view) return
        player.camera.setCamera("minecraft:free", view)
        outside = true
    }
    function lookBack() {
        if (outside && player.isValid()) player.camera.clear()
        outside = false
    }

    function charge(t, total) {
        const { dimension: dim, location: pos } = player, p = Math.min(1, t / total), left = total - t
        const rising = Math.round(total * 0.28), squeeze = 16 // quando o chakra começa a subir do chão; ticks da esfera comprimida antes do estouro
        if (t === 0) { // o primeiro sinal
            fx(dim, "surto", pos, { num: 12, raio: 0.9, tam: 0.3, vel: 3, fora: 0.5 })
            shock(dim, pos, 4 * force, 0.5)
            sound(dim, "mob.warden.sonic_charge", pos, 2, 0.7)
            sound(dim, "fire.ignite", pos, 2, 0.5)
        }
        // ferve no corpo
        if (t % 3 === 0) fx(dim, "bolha", pos, { num: 3 + p * 7, raio: 0.6 + p * 0.7, alto: 1.7, tam: 1 + p * 0.5 })
        if (t % 4 === 0) fx(dim, "lingua", pos, { num: 4 + p * 7, raio: 0.7 + p * 1.1, tam: 0.22 + p * 0.3 * force, vel: 1.2 + p * 2.4, fora: 0.15 })
        // as pedras sobem e o chakra em volta é sugado, cada vez de mais longe
        if (t % 7 === 0 && p > 0.12) fx(dim, "pedra", pos, { num: 4 + p * 12 * force, raio: 2 + p * 3.5 * force, alto: 1.5 + p * 4 * force })
        if (t % 3 === 1 && p > 0.1) fx(dim, "risco", up(pos, 0.3), { num: 3 + p * 9, raio: 2.5 + p * 4.5 * force })
        if (t % 6 === 0) fx(dim, "brasa", pos, { num: 3 + p * 7, raio: 1.5 + p * 3 * force, alto: 2 })
        // o coração bate mais depressa, e o chão racha em volta a cada pancada
        const beat = p < 0.4 ? 16 : p < 0.75 ? 12 : 8
        if (t % beat === 0 && left > 4) {
            sound(dim, "mob.warden.heartbeat", pos, 3, 0.7 + p * 0.8)
            shock(dim, pos, (2.5 + p * 4) * force, 0.55)
            shakeCamera(player, Math.min(3, (0.15 + p * 0.75) * force).toFixed(2), 0.6)
            if (p > 0.15) {
                crack(dim, around(pos, t * 2.4, (0.8 + p * 2.6) * force), 0.9 + p * 1.1 * force)
                sound(dim, "random.explode", pos, 0.7, 1.5 - p * 0.5)
            }
        }
        // o chakra sobe do chão girando em volta dele até se fechar em cima; no fim, comprime e gira cada vez mais depressa
        if (t === rising) {
            sound(dim, "mob.enderdragon.flap", pos, 3, 0.5)
            sound(dim, "mob.ravager.roar", pos, 2, 0.5)
        }
        if (t >= rising && t % 2 === 0) {
            const center = up(pos, 1), closed = smooth((t - rising) / (total - squeeze - rising)), squeezed = Math.max(0, 1 - left / squeeze)
            const radiusAt = part => sphere * (0.72 + 0.28 * closed) * (1 - 0.45 * smooth(part)) * (1 + 0.04 * Math.sin(t * 0.4))
            shell(dim, center, {
                amount: 0.15 + 0.85 * closed + squeezed * 0.3, radius: radiusAt(squeezed), end: radiusAt(Math.min(1, squeezed && squeezed + 0.5)),
                top: -0.25 + 1.25 * closed, floor: -0.85, spin: 150 + 70 * closed + 420 * squeezed * squeezed, size: 0.7 * (1 + (force - 1) * 0.35), seconds: squeezed ? 0.5 : 0.75, light: 1.2 + squeezed * 0.5,
            })
        }
        if (left === squeeze) {
            sound(dim, "mob.warden.sonic_charge", pos, 3, 1.3)
            if (release) lookFromOutside(release.radius + 10)
        }
        if (left < squeeze && t % 2 === 0) fx(dim, "risco", up(pos, 0.6), { num: 12, raio: 7 * force })
        if (release?.sky > 0 && p > 0.35 && t % 10 === 0) paintSky(dim, pos, sky)
        if (outside) lockMovement(player, 4)
    }

    function burst() {
        const { dimension: dim, location: pos } = player
        player.playAnimation("animation.kc_cloak4.ruge", { blendOutTime: 0.2 })

        const reach = 6 * force
        shell(dim, up(pos, 1), { amount: 2.6, body: 0.4, radius: sphere * 0.6, end: reach * 1.05, floor: -0.85, spin: 260, rise: 2.5 * force, size: 0.9 * force, seconds: 0.55, light: 1.5 }) // a esfera se rasga para fora
        fx(dim, "clarao", up(pos, 1.2), { tam: 3 * force, vida: 0.35 })
        fx(dim, "casca", up(pos, 1), { raio: reach * 1.2, vida: 0.5 })
        shock(dim, pos, reach * 2, 0.7)
        shock(dim, pos, reach * 1.3, 0.6, 1.4)
        fx(dim, "frente", pos, { num: 34 * force, raio: reach * 1.3, tam: 0.7 * force, vida: 0.7 })
        fx(dim, "poeira", pos, { num: 34 * force, raio: reach * 1.5, tam: 0.9 * force, vida: 0.9 })
        fx(dim, "entulho", pos, { num: 24 * force, raio: 2 * force, vel: 11 * force, tam: 0.8 + force * 0.3 })
        fx(dim, "lingua", pos, { num: 18 * force, raio: 1.6 * force, tam: 0.6 * force, vel: 6, fora: 0.6 })
        for (let i = 0; i < 7; i++) crack(dim, around(pos, i / 7 * Math.PI * 2 + random(-0.3, 0.3), random(1.6, 3.4) * force), random(1.4, 2.1) * force)
        player.camera.fade({ fadeColor: { red: 0.55, green: 0.02, blue: 0.02 }, fadeTime: { fadeInTime: 0, holdTime: 0.05, fadeOutTime: 0.45 } })
        sound(dim, "random.explode", pos, 4, 0.55)
        sound(dim, "mob.warden.sonic_boom", pos, 4, 0.7)
        sound(dim, "ambient.weather.thunder", pos, 4, 0.8)
        shakeCamera(player, Math.min(4, 2.4 * force).toFixed(2), 1.4)
        if (release) {
            const ground = onGround(dim, pos, 1, 6)
            crater = { ground, steps: sweep(player, ground, release), done: false }
            player.addEffect("slow_falling", HELD, { showParticles: false }) // o chão some debaixo dele
        } else for (const target of targetsIn(player, dim, up(pos, 1), reach)) {
            const away = { x: target.location.x - pos.x, z: target.location.z - pos.z }, far = Math.hypot(away.x, away.z) || 1
            shove(target, { x: away.x / far, z: away.z / far }, PUSH[cloak], 0.5)
        }
    }

    // false quando acabou
    function after(t) {
        const { dimension: dim, location: pos } = player, total = release ? RELEASING : BURST, p = 1 - t / total
        beam(dim, pos, BEAM[cloak], t, release && t > 12 ? release.radius * 0.8 : 0) // dentro do domo ele não aparece
        if (t === 4) sound(dim, "mob.enderdragon.growl", pos, 4, 0.6)
        if (t === 7) sound(dim, "mob.ravager.roar", pos, 4, 0.5)
        if (t === 6 || t === 13) shock(dim, pos, (t === 6 ? 9 : 6) * force, 0.6, t * 0.1)
        if (t % 3 === 0) fx(dim, "lingua", pos, { num: 3 + p * 12, raio: (0.9 + p * 0.9) * force, tam: (0.25 + p * 0.35) * force, vel: 2 + p * 4, fora: 0.25 })
        if (t % 5 === 0) fx(dim, "brasa", pos, { num: 6 + p * 12, raio: 5 * force, alto: 4 })
        if (t > 8 && t % 4 === 0 && p > 0.25) fx(dim, "gota", pos, { num: 10 * force, raio: 5 * force, alto: 9 })
        if (!release && t > 14 && t % 6 === 0 && p > 0.15) fx(dim, "fumaca", pos, { num: 4 * force, raio: 3 * force, tam: 1.1 * force })
        if (t % 8 === 0 && p > 0.3) shakeCamera(player, Math.min(3, p * 1.5 * force).toFixed(2), 0.6)
        if (release) releaseStep(dim, pos, t)
        if (t < total) return true
        stop()
        return false
    }

    function releaseStep(dim, pos, t) {
        const { ground } = crater, { radius } = release
        if (t < HELD) lockMovement(player, 4)
        if (!crater.done) crater.done = crater.steps.next().done
        if (release.sky > 0 && t < 70 && t % 10 === 0) paintSky(dim, ground, sky)
        // o domo acompanha a onda que varre o chão, gira e, no fim, se rasga subindo
        if (t < 60 && t % 2 === 0) {
            const frontAt = tick => Math.min(radius, radius / SWEEP * (tick + 1)), torn = t >= 50
            shell(dim, ground, {
                amount: torn ? 1.1 - (t - 50) * 0.09 : 1.25, body: torn ? 0.3 : 1, radius: frontAt(t), end: torn ? radius * 1.3 : frontAt(t + 17) * (t === 18 || t === 34 ? 1.1 : 1),
                low: -0.03, floor: 0, spin: 46, rise: torn ? radius * 0.6 : 0, size: radius * (0.07 + 0.065 * frontAt(t) / radius), seconds: 0.85, light: 1.25,
            })
        }
        if (t === 2) fx(dim, "casca", up(ground, 1), { raio: radius * 1.5, vida: 0.8 })
        if (t === 18 || t === 34) { // o domo pulsa: outra onda passa por cima do que sobrou
            shock(dim, ground, radius * 2, 0.9, 1)
            fx(dim, "casca", up(ground, 1), { raio: radius * 1.6, vida: 0.7 })
            fx(dim, "entulho", ground, { num: 40, raio: radius, vel: 13, tam: 1.6 })
            sound(dim, "random.explode", ground, 5, t === 18 ? 0.6 : 0.45)
            shakeCamera(player, 3.2, 1)
        }
        if (t > 14 && t < 54 && t % 3 === 0) { // chamas de chakra em volta do domo
            for (let i = 0; i < 4; i++) fx(dim, "lingua", onGround(dim, around(ground, t * 0.7 + i * Math.PI / 2, radius * 1.02)), { num: 4, raio: 1.4, tam: 0.95, vel: 4.5, fora: 0.2 })
            fx(dim, "pedra", ground, { num: 14, raio: radius * 1.1, alto: radius * 0.8 })
        }
        if (t === 50) { // e se rasga
            sound(dim, "mob.enderdragon.growl", ground, 5, 0.45)
            sound(dim, "mob.warden.sonic_boom", ground, 4, 0.5)
            fx(dim, "frente", up(ground, 0.5), { num: 70, raio: radius * 1.5, tam: 1.1, vida: 0.9 })
            shock(dim, ground, radius * 2.4, 1.1, 0.6)
            fx(dim, "poeira", ground, { num: 26, raio: radius * 1.7, tam: 1.5, vida: 0.9 })
            for (let i = 0; i < 7; i++) fx(dim, "fumaca", onGround(dim, around(ground, i * 0.9, radius * 0.85)), { num: 2, raio: 2.5, tam: 2 }) // vapor de chakra, sem cobrir quem está no meio
            if (outside) lookFromOutside(11) // a câmera chega perto
            player.playAnimation("animation.kc_cloak4.ruge", { blendOutTime: 0.2 }) // e é assim que ele reaparece
            sound(dim, "mob.ravager.roar", ground, 5, 0.4)
            shakeCamera(player, 2.4, 1.2)
        }
        if (t > 48 && t < 88 && t % 3 === 0) {
            fx(dim, "gota", ground, { num: 26, raio: radius, alto: radius * 0.9 })
            fx(dim, "brasa", ground, { num: 22, raio: radius, alto: radius * 0.5 })
        }
        if (t > 76 && t % 6 === 0) for (let i = 0; i < 3; i++) fx(dim, "fumaca", onGround(dim, around(ground, random(0, 7), random(0.2, 0.95) * radius)), { num: 4, raio: 2.5, tam: 2 })
        if (t === HELD) lookBack()
        if (t === 84) clearSky(sky)
    }

    function stop() {
        lookBack()
        clearSky(sky)
    }
    return { charge, burst, after, stop }
}

//-----------------LIBERAÇÃO DOS MANTOS 6 E 7------------------------//
// A borda do domo, um passo por tick: fere e arremessa quem ela alcança, abre a cratera e levanta o que estava no chão
function* sweep(player, ground, release) {
    const dim = player.dimension, { radius, damage, knockback } = release, hit = new Set(), speed = radius / SWEEP
    const digs = release.breaks > 0 && release.crater > 0 && WHOLE_WORLD.has(dim.id)
    const fronts = digs ? devastate(dim, ground, radius, release.crater, speed) : plain(radius, speed)
    fx(dim, "poeira", ground, { num: 70, raio: radius * 1.25, tam: 2.1, vida: 0.95 })
    let t = 0
    for (const front of fronts) {
        for (const target of targetsIn(player, dim, up(ground, 1), front + 1)) {
            if (hit.has(target.id)) continue
            hit.add(target.id)
            const away = { x: target.location.x - ground.x, z: target.location.z - ground.z }, far = Math.hypot(away.x, away.z) || 1, part = Math.min(1, far / radius)
            hurt(player, target, damage * (1 - 0.4 * part), "manto6_liberacao")
            if (canHurt(target, player)) shove(target, { x: away.x / far, z: away.z / far }, knockback, 0.9)
        }
        const turn = t * 1.3
        for (let i = 0; i < 6; i++) {
            const spot = onGround(dim, around(ground, turn + i / 6 * Math.PI * 2, front))
            fx(dim, "lingua", spot, { num: 4, raio: 1 + front * 0.08, tam: 1, vel: 5, fora: 0.3 })
        }
        if (t % 2 === 0) for (let i = 0; i < 2; i++) {
            const angle = turn + i * Math.PI + random(-0.4, 0.4), out = random(0.35, 0.8)
            if (digs) throwDebris(dim, up(around(ground, angle, front), 1.5), { x: Math.cos(angle) * out, y: random(0.6, 1.1), z: Math.sin(angle) * out }, Math.random() < 0.5 ? 1 : 2)
        }
        t++
        yield
    }
}
function* plain(radius, speed) {
    for (let r = speed; r < radius + speed; r += speed) yield Math.min(r, radius)
}
