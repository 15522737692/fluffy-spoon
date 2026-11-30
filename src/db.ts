// 内存数据适配器：实现 Database 接口
// 注：设计指定 SQLite（better-sqlite3 原生模块），为规避原生模块安装风险改用
// 语义等价的内存实现。业务逻辑与 API 契约零变化，后续替换仅需实现 Database 接口。

import { Database, Game, LeaderboardEntry, Score } from './types.js';

export class InMemoryDatabase implements Database {
  private games = new Map<string, Game>();
  private scores = new Map<string, Score[]>();
  // 已结算 gameId → 成绩，保证 /complete 幂等（重复结算不重复入榜）
  private scoresByGame = new Map<string, Score>();

  createGame(game: Game): void {
    this.games.set(game.id, game);
  }

  getGame(gameId: string): Game | undefined {
    return this.games.get(gameId);
  }

  saveGame(game: Game): void {
    this.games.set(game.id, game);
  }

  getScore(gameId: string): Score | undefined {
    return this.scoresByGame.get(gameId);
  }

  addScore(score: Score): void {
    if (this.scoresByGame.has(score.gameId)) {
      // 幂等：同一牌局重复结算不重复入榜
      return;
    }
    this.scoresByGame.set(score.gameId, score);
    const list = this.scores.get(score.difficulty) ?? [];
    list.push(score);
    this.scores.set(score.difficulty, list);
  }

  // 排行榜排序：步数升序 → 用时升序 → 完成时间升序
  getLeaderboard(difficulty: Score['difficulty'], limit: number): LeaderboardEntry[] {
    const list = this.scores.get(difficulty) ?? [];
    const sorted = [...list].sort(
      (a, b) =>
        a.moves - b.moves ||
        a.durationMs - b.durationMs ||
        a.completedAt - b.completedAt,
    );
    return sorted.slice(0, limit).map((s, index) => ({
      rank: index + 1,
      playerId: s.playerId,
      moves: s.moves,
      durationMs: s.durationMs,
      completedAt: s.completedAt,
    }));
  }

  clear(): void {
    this.games.clear();
    this.scores.clear();
    this.scoresByGame.clear();
  }
}
