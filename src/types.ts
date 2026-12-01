// 领域类型定义：记忆卡片（翻牌配对）后端

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface Card {
  // 全局唯一 ID，路由层生成，跨局不复用（保证 AC-7「越权卡」可识别）
  id: string;
  // 配对标识：两张卡 value 相同即为一对
  value: string;
  // 该卡是否已被翻开（面向当前回合的瞬时状态）
  faceUp: boolean;
  // 该卡是否已永久匹配消除
  matched: boolean;
}

export type GameStatus = 'in_progress' | 'completed';

export interface Game {
  id: string;
  playerId: string;
  difficulty: Difficulty;
  cards: Card[];
  // 当前待配对的第一张翻开卡（全局唯一 cardId），无则为 null
  flippedCardId: string | null;
  moves: number;
  startTime: number;
  endTime: number | null;
  status: GameStatus;
}

export interface FlipResult {
  matched: boolean;
  gameCompleted: boolean;
  game: Game;
}

export interface Score {
  gameId: string;
  playerId: string;
  difficulty: Difficulty;
  moves: number;
  // 用时毫秒
  durationMs: number;
  completedAt: number;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  moves: number;
  durationMs: number;
  completedAt: number;
}

// 数据层接口：业务逻辑与存储解耦，后续可替换为 SQLite/Postgres
export interface Database {
  createGame(game: Game): void;
  getGame(gameId: string): Game | undefined;
  saveGame(game: Game): void;
  getScore(gameId: string): Score | undefined;
  addScore(score: Score): void;
  getLeaderboard(difficulty: Difficulty, limit: number): LeaderboardEntry[];
  clear(): void;
}
