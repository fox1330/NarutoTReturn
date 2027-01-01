import * as mc from "@minecraft/server"
import { addVec, canHurt, effect, groundAt, hurt, shakeCamera, shove, sound, targetsIn, up } from "../jutsus/elements/base.js"
import { devastate, throwDebris } from "../jutsus/destruction.js"
import { lockMovement } from "./inputLock.js"
import { tune } from "./loadBalance.js"

// O que se vê na transformação dos mantos 4 a 6 (transformation.js diz quando cada parte começa).
// Carga: o chakra ferve no corpo, racha o chão, levanta pedras e se fecha numa esfera que gira em volta dele.
// Estouro: a esfera comprime e se abre numa coluna de chakra. No manto 6 vem a liberação: um domo varre tudo em volta e abre uma cratera.
// Modelos: fox:esfera_manto e fox:liberacao_manto. Partículas: mt_ (particles/mantos).

const POWER = { kc_cloak4: 1, kc_cloak5: 1.25, kc_cloak6: 1.6 } // tamanho dos efeitos em cada manto
const PUSH = { kc_cloak4: 4, kc_cloak5: 5 } // força da onda do estouro
for (const [cloak, name] of [["kc_cloak4", "Kc_cloak 4"], ["kc_cloak5", "Kc_cloak 5"]]) tune(["modes", name], { transformation_knockback: [PUSH, cloak, { max: 30 }] })
// A liberação do manto 6. damage: no centro; na borda chega a 60% dele. breaks e crater: se abre uma cratera, e a profundidade dela
const RELEASE = { damage: 25, radius: 16, knockback: 6, breaks: 1, crater: 4, camera: 1, sky: 1 }
tune(["modes", "Kc_cloak 6"], {
    release_damage: [RELEASE, "damage"],
    release_radius: [RELEASE, "radius", { min: 4, max: 48 }],
    release_knockback: [RELEASE, "knockback", { max: 30 }],
    release_breaks_blocks: [RELEASE, "breaks", { max: 1, integer: true }],
    release_crater_depth: [RELEASE, "crater", { max: 20 }],
    release_outside_camera: [RELEASE, "camera", { max: 1, integer: true }],
    release_red_sky: [RELEASE, "sky", { max: 1, integer: true }],
})

const BURST = 60, RELEASING = 104 // ticks depois do estouro: nos mantos 4 e 5, e no 6
const HELD = 74 // na liberação, ele fica no lugar até aqui
const WHOLE_WORLD = new Set(["overworld", "nether", "the_end"].map(id => `minecraft:${id}`)) // nas dimensões do addon nada quebra
const MODELS = ["fox:esfera_manto", "fox:liberacao_manto"], owned = new Set() // ids das que estão em uso
function spawnModel(dim, type, pos) {
    const model = dim.spawnEntity(type, pos)
    owned.add(model.id)
    return model
}
function removeModel(model) {
    if (!model) return
    owned.delete(model.id)
    if (model.isValid()) model.remove()
}
const isSix = cloak => cloak === "kc_cloak6"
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
    const force = POWER[cloak], six = isSix(cloak), sky = new Set()
    let sphere, release, outside = false, crater

    const removeSphere = () => {
        removeModel(sphere)
        sphere = undefined
    }
    function lookFromOutside(reach) {
        const view = RELEASE.camera > 0 && wideView(player, reach)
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
        const closing = Math.round(total * 0.42), squeeze = 16 // quando a esfera começa a se fechar; ticks comprimida antes do estouro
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
        // a esfera se fecha em volta dele
        if (t === closing && !sphere) {
            sphere = spawnModel(dim, "fox:esfera_manto", pos)
            sphere.setProperty("fox:ritmo", Math.min(5, 20 / Math.max(4, total - squeeze - closing)))
            sound(dim, "mob.enderdragon.flap", pos, 3, 0.5)
            sound(dim, "mob.ravager.roar", pos, 2, 0.5)
        }
        if (sphere?.isValid() && Math.hypot(sphere.location.x - pos.x, sphere.location.y - pos.y, sphere.location.z - pos.z) > 0.05) sphere.teleport(pos)
        if (left === squeeze) {
            if (sphere?.isValid()) sphere.setProperty("fox:fase", 1)
            sound(dim, "mob.warden.sonic_charge", pos, 3, 1.3)
            if (six) lookFromOutside(26)
        }
        if (left < squeeze && t % 2 === 0) fx(dim, "risco", up(pos, 0.6), { num: 12, raio: 7 * force })
        if (six && RELEASE.sky > 0 && p > 0.35 && t % 10 === 0) paintSky(dim, pos, sky)
        if (outside) lockMovement(player, 4)
    }

    function burst() {
        const { dimension: dim, location: pos } = player
        if (sphere?.isValid()) sphere.setProperty("fox:fase", 2)
        mc.system.runTimeout(removeSphere, 10)
        release = spawnModel(dim, "fox:liberacao_manto", pos)
        release.setProperty("fox:nivel", Number(cloak.at(-1)))
        release.setProperty("fox:raio", RELEASE.radius)
        player.playAnimation("animation.kc_cloak4.ruge", { blendOutTime: 0.2 })

        const reach = 6 * force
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
        if (six) {
            const ground = onGround(dim, pos, 1, 6)
            crater = { ground, steps: sweep(player, ground), done: false }
            player.addEffect("slow_falling", HELD, { showParticles: false }) // o chão some debaixo dele
        } else for (const target of targetsIn(player, dim, up(pos, 1), reach)) {
            const away = { x: target.location.x - pos.x, z: target.location.z - pos.z }, far = Math.hypot(away.x, away.z) || 1
            shove(target, { x: away.x / far, z: away.z / far }, PUSH[cloak], 0.5)
        }
    }

    // false quando acabou
    function after(t) {
        const { dimension: dim, location: pos } = player, total = six ? RELEASING : BURST, p = 1 - t / total
        if (t === 4) sound(dim, "mob.enderdragon.growl", pos, 4, 0.6)
        if (t === 7) sound(dim, "mob.ravager.roar", pos, 4, 0.5)
        if (t === 6 || t === 13) shock(dim, pos, (t === 6 ? 9 : 6) * force, 0.6, t * 0.1)
        if (t % 3 === 0) fx(dim, "lingua", pos, { num: 3 + p * 12, raio: (0.9 + p * 0.9) * force, tam: (0.25 + p * 0.35) * force, vel: 2 + p * 4, fora: 0.25 })
        if (t % 5 === 0) fx(dim, "brasa", pos, { num: 6 + p * 12, raio: 5 * force, alto: 4 })
        if (t > 8 && t % 4 === 0 && p > 0.25) fx(dim, "gota", pos, { num: 10 * force, raio: 5 * force, alto: 9 })
        if (!six && t > 14 && t % 6 === 0 && p > 0.15) fx(dim, "fumaca", pos, { num: 4 * force, raio: 3 * force, tam: 1.1 * force })
        if (t % 8 === 0 && p > 0.3) shakeCamera(player, Math.min(3, p * 1.5 * force).toFixed(2), 0.6)
        if (six) releaseStep(dim, pos, t)
        if (t < total) return true
        stop()
        return false
    }

    function releaseStep(dim, pos, t) {
        const { ground } = crater, { radius } = RELEASE
        if (t < HELD) lockMovement(player, 4)
        if (!crater.done) crater.done = crater.steps.next().done
        if (RELEASE.sky > 0 && t < 70 && t % 10 === 0) paintSky(dim, ground, sky)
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
        removeSphere()
        removeModel(release)
        release = undefined
        lookBack()
        clearSky(sky)
    }
    return { charge, burst, after, stop }
}

//-----------------LIBERAÇÃO DO MANTO 6------------------------//
// A borda do domo, um passo por tick: fere e arremessa quem ela alcança, abre a cratera e levanta o que estava no chão
function* sweep(player, ground) {
    const dim = player.dimension, { radius, damage, knockback } = RELEASE, hit = new Set(), speed = radius / 15
    const digs = RELEASE.breaks > 0 && RELEASE.crater > 0 && WHOLE_WORLD.has(dim.id)
    const fronts = digs ? devastate(dim, ground, radius, RELEASE.crater, speed) : plain(radius, speed)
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

// Esferas e colunas sem dono: do mundo que foi fechado no meio da transformação
const isLost = entity => entity.isValid() && MODELS.includes(entity.typeId) && !owned.has(entity.id)
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => {
    // no tick seguinte: o evento também pode vir de uma que acabou de ser criada aqui, antes de entrar na lista
    if (entity.isValid() && MODELS.includes(entity.typeId)) mc.system.run(() => { if (isLost(entity)) entity.remove() })
})
mc.system.run(() => {
    for (const id of WHOLE_WORLD) for (const type of MODELS) for (const entity of mc.world.getDimension(id).getEntities({ type })) if (isLost(entity)) entity.remove()
})
