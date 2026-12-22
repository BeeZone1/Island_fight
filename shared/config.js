// Общие константы игры — используются и сервером, и клиентом.

export const TICK_RATE = 30;
export const MAX_PLAYERS = 3;

export const ISLAND_RADIUS = 140;
export const ISLAND_DIST = 205; // расстояние от центра карты до центра острова
export const ISLANDS = [0, 1, 2].map((i) => {
  const a = Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return { x: Math.round(Math.cos(a) * ISLAND_DIST * 100) / 100, z: Math.round(Math.sin(a) * ISLAND_DIST * 100) / 100 };
});

export const TEAM_COLORS = [0xe74c3c, 0x3498db, 0x2ecc71];
export const TEAM_CSS = ['#e74c3c', '#3498db', '#2ecc71'];
export const TEAM_NAMES = ['Красный', 'Синий', 'Зелёный'];

// Персонажи из Quaternius Pirate Kit (client/models/pirate/Characters_<id>.gltf)
export const SKINS = [
  { id: 'Captain_Barbarossa', name: 'Капитан Барбаросса' },
  { id: 'Anne', name: 'Энн' },
  { id: 'Henry', name: 'Генри' },
  { id: 'Mako', name: 'Мако (акула)' },
  { id: 'Sharky', name: 'Шарки (акула)' },
  { id: 'Skeleton', name: 'Скелет' },
];

export const GRAVITY = 30; // гравитация для снарядов
export const SEA_LEVEL = 0;
export const CENTER_HEIGHT = 5; // высота земли в центре острова (площадка пушки)

export const PLAYER = {
  hp: 100,
  lives: 3,
  speed: 11,
  sprint: 17,
  jump: 9,
  gravity: 25,
  hitHeight: 1.0, // центр хитбокса над ступнями
  hitRadius: 1.2, // прямое попадание снаряда
  respawnTime: 4,
  invuln: 2.5,
  deepWater: -2.2, // если земля ниже этого — игрок «утонул»
};

export const FALL_DAMAGE = 25;

export const CANNON = {
  pivotY: CENTER_HEIGHT + 7.5, // высота оси ствола над уровнем моря
  barrelLen: 14, // от оси до дула
  seatDist: 7, // где стоит стрелок (позади казённой части)
  mountDist: 9.5, // насколько близко нужно подойти к центру, чтобы сесть за пушку
  baseRadius: 5.5, // коллизия основания
  reload: 2.5,
  vmin: 40,
  vmax: 135, // дальность при 45° ≈ 600 м — достаёт до дальнего края любого острова
  pitchMin: (30 * Math.PI) / 180, // ниже нельзя: только навесом, без стрельбы прямой наводкой
  pitchMax: (72 * Math.PI) / 180,
  chargePeriod: 1.6, // секунд на 0 → 100% мощности
};

// Типы снарядов / временное оружие. crater — воронка в земле: радиус и глубина в центре (м)
export const WEAPONS = {
  normal: { name: 'Ядро', icon: '💣', radius: 9, damage: 50, speedMul: 1, gravMul: 1, size: 0.9, color: 0x2b2b2b, reload: 2.5, crater: { r: 12.5, depth: 10.5 } },
  cluster: { name: 'Кассетная бомба', icon: '🎆', radius: 6.5, damage: 32, speedMul: 1, gravMul: 1, size: 1.1, color: 0xff8c1a, bomblets: 7, reload: 3, desc: 'распадается на 7 бомб', crater: { r: 11, depth: 7.5 } },
  bomblet: { name: 'Суббоеприпас', icon: '🎆', radius: 6.5, damage: 32, speedMul: 1, gravMul: 1, size: 0.5, color: 0xffb347, crater: { r: 8, depth: 6 } },
  homing: { name: 'Самонаводящаяся ракета', icon: '🚀', radius: 7.5, damage: 55, speedMul: 1, gravMul: 1, size: 0.8, color: 0xe0e0e0, reload: 3, desc: 'наводится на врага', crater: { r: 11.5, depth: 10 } },
  mega: { name: 'Мега-бомба', icon: '☢️', radius: 20, damage: 80, speedMul: 0.775, gravMul: 0.6, size: 2.4, color: 0x9b1d1d, reload: 4, desc: 'огромный взрыв', crater: { r: 28, depth: 16 } },
  triple: { name: 'Тройной залп', icon: '💣💣💣', radius: 8, damage: 38, speedMul: 1, gravMul: 1, size: 0.8, color: 0x3d3dff, spread: 0.075, reload: 2.5, desc: 'веер из 3 ядер', crater: { r: 11, depth: 9 } },
  // скорострел: много мелких ядер с короткой перезарядкой
  rapid: { name: 'Скорострел', icon: '🔫', radius: 5, damage: 18, speedMul: 1, gravMul: 1, size: 0.5, color: 0x6b8e23, reload: 0.45, shots: 10, desc: '10 быстрых ядер', crater: { r: 6, depth: 4 } },
  // снайперское: та же дальность (gravMul = speedMul²), но полёт в 1.6 раза быстрее
  sniper: { name: 'Снайперское ядро', icon: '🎯', radius: 5, damage: 90, speedMul: 1.6, gravMul: 2.56, size: 0.7, color: 0x00bcd4, reload: 3, desc: 'летит в 1.6 раза быстрее, узкий мощный взрыв', crater: { r: 8, depth: 7 } },
  // попрыгунчик: отскакивает от земли bounces раз, взрывается при следующем касании или о игрока
  bouncer: { name: 'Попрыгунчик', icon: '🏀', radius: 9, damage: 45, speedMul: 1, gravMul: 1, size: 1.0, color: 0xe91e63, reload: 3, bounces: 2, desc: 'отскакивает от земли 2 раза', crater: { r: 12, depth: 9 } },
  // напалм: после взрыва остаётся горящая зона, урон в секунду всем, кто в ней стоит
  napalm: { name: 'Напалм', icon: '🔥', radius: 7, damage: 25, speedMul: 1, gravMul: 1, size: 1.0, color: 0xff6f00, reload: 3.5, burn: { r: 13, t: 6, dps: 22 }, desc: 'горящая зона на 6 с', crater: { r: 9, depth: 5 } },
  // землеройка: слабый урон, но огромная глубокая яма (почти всегда с водой)
  drill: { name: 'Землеройка', icon: '⛏️', radius: 7, damage: 20, speedMul: 1, gravMul: 1, size: 1.1, color: 0x795548, reload: 3, desc: 'роет огромную яму с водой', crater: { r: 24, depth: 22 } },
};

export const PICKUP_TYPES = ['cluster', 'homing', 'mega', 'triple', 'rapid', 'sniper', 'bouncer', 'napalm', 'drill'];
export const PICKUP_COLORS = { cluster: 0xff8c1a, homing: 0xeeeeee, mega: 0xff2222, triple: 0x5a5aff, rapid: 0xb0ff3a, sniper: 0x00e5ff, bouncer: 0xff66cc, napalm: 0xffd000, drill: 0x9c6b3a };
export const PICKUP = {
  firstAt: 8,
  interval: [12, 20],
  lifetime: 25,
  shots: 3, // по умолчанию; у оружия может быть своё (WEAPONS[k].shots)
  duration: 30,
  radius: 2.8,
};
