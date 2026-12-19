'use strict';

/**
 * Full-fidelity export for one account's data scope.
 *
 * Unlike `GET /api/shoots` (capped for UI rendering and omitting internal
 * columns and child rows), this returns every shoot owned by `scope.targetId`
 * along with its full coordinator record, owner metadata, dedupe hash,
 * payment ledger rows and media links — everything needed to migrate into
 * another database without losing data.
 */
class ExportService {
  /**
   * @param {{ shootRepository: import('../repositories/shoot-repository').ShootRepository,
   *           paymentRepository: import('../repositories/payment-repository').PaymentRepository,
   *           mediaRepository: import('../repositories/media-repository').MediaRepository }} deps
   */
  constructor({ shootRepository, paymentRepository, mediaRepository }) {
    this.shootRepository = shootRepository;
    this.paymentRepository = paymentRepository;
    this.mediaRepository = mediaRepository;
  }

  /**
   * @param {import('../domain/data-scope').DataScope} scope
   * @returns {Promise<object[]>}
   */
  async exportShoots(scope) {
    const shoots = await this.shootRepository.findAllForExport(scope.targetId);
    if (!shoots.length) return [];

    const shootIds = shoots.map((shoot) => shoot.id);
    const [payments, media] = await Promise.all([
      this.paymentRepository.listByShoots(shootIds),
      this.mediaRepository.listByShoots(shootIds)
    ]);

    const paymentsByShoot = groupByShootId(payments);
    const mediaByShoot = groupByShootId(media);

    return shoots.map((shoot) => ({
      ...shoot,
      payments: paymentsByShoot.get(shoot.id) || [],
      media: mediaByShoot.get(shoot.id) || []
    }));
  }
}

function groupByShootId(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.shoot_id)) grouped.set(row.shoot_id, []);
    grouped.get(row.shoot_id).push(row);
  }
  return grouped;
}

module.exports = { ExportService };
