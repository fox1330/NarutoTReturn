// Avisa quando alguém começa e termina um jutsu, sem que os jutsus precisem conhecer quem quer saber (sharinganCopy.js).
const listeners = []
/** fn(player, item, phase, held): phase é "start" ou "end"; held diz que o jutsu precisa do item na mão até acabar */
export const onJutsu = fn => listeners.push(fn)
export function announceJutsu(player, item, phase, held = false) {
    for (const fn of listeners) try { fn(player, item, phase, held) } catch (error) { console.warn(`[jutsu events] ${error}`) }
}
