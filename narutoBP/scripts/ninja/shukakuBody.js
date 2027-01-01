// Quem está dentro do próprio Shukaku (jutsus/tanukiNeiri.js). Fica separado para os outros arquivos poderem perguntar sem depender dele.
const bodies = new Map() // id do jogador -> o corpo dele
/** entity: a entidade montada. act(name, ticks): faz a animação de um jutsu. point(name, t): onde a mão ou a boca está nela. busy(): já está em outro jutsu. wake(): acorda quem dorme */
export const shukakuBody = player => bodies.get(player.id)
export const inShukaku = player => bodies.has(player.id)
export const enterBody = (player, body) => bodies.set(player.id, body)
export const leaveBody = id => bodies.delete(id)
