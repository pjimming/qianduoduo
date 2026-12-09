'use strict';

const path = require('node:path');
const { listBackups } = require('../../../lib/backup');
const {
  TARGET_ANNUALIZED,
  buildHoldingAmountsByDate,
  buildReview,
  buildWindows,
  enrichRecords,
  shiftDate,
  summarize,
  todayShanghai,
} = require('../../../lib/metrics');
const { buildProductView } = require('../../../lib/products');
const { buildHoldingReviews } = require('../../../lib/holdings-review');
const { adaptSnapshot } = require('../r2-strategy/evidence');
const {
  buildReturnAttribution,
} = require('../../../lib/return-attribution');
const { buildHoldingPerformance } = require('./holding-performance');
const { readDisclosedPerformance } = require('./disclosed-performance');
const { buildCapitalFunding } = require('../../../lib/capital-funding');

const DASHBOARD_SECTIONS = Object.freeze([
  'summary',
  'overview',
  'ledger',
  'trades',
  'products',
  'evaluation',
  'inbox',
]);
const DASHBOARD_SECTION_SET = new Set(DASHBOARD_SECTIONS);

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readScreening(screening, today) {
  const fallback = {
    available: false,
    blockers: ['screening_unavailable'],
    rows: [],
    date: today,
    run_id: null,
    eligible_count: 0,
  };
  if (!screening || typeof screening.executionSnapshot !== 'function') {
    return fallback;
  }
  try {
    const adapted = adaptSnapshot(screening.executionSnapshot(), today);
    const rows = Array.isArray(adapted.rows) ? adapted.rows : [];
    return {
      available: adapted.available === true,
      blockers: Array.isArray(adapted.blockers) ? adapted.blockers : [],
      rows,
      date: adapted.date || today,
      run_id: adapted.run?.id ?? null,
      eligible_count: rows.filter((row) => row.automatic_eligible === true)
        .length,
    };
  } catch {
    return fallback;
  }
}

function v9Metadata(row) {
  const performance = row.performance || {};
  return {
    automatic_eligible: true,
    rank: row.rank ?? null,
    group: row.group || '',
    category: row.category || '',
    term_days: row.term?.days ?? null,
    status: row.screening_status || '',
    yield_1m_pct: finiteOrNull(performance['1m']),
    reference_value_pct: finiteOrNull(row.reference?.value_pct),
    evidence_tier: row.evidence_tier || '',
    evidence_hash: row.evidence_hash || '',
    run_id: row.run_id ?? null,
    performance_date: row.performance_date || '',
    quota: row.quota || null,
    min_amount: row.min_amount ?? null,
    returns: {
      return_1m: finiteOrNull(performance['1m']),
      return_3m: finiteOrNull(performance['3m']),
      return_6m: finiteOrNull(performance['6m']),
      return_1y: finiteOrNull(performance['1y']),
    },
  };
}

function attachV9Evidence(products, screeningView) {
  if (!screeningView.available || !screeningView.rows.length) return products;
  const byCode = new Map();
  for (const row of screeningView.rows) {
    const code = row.mapping?.product_code;
    if (code && row.automatic_eligible === true) byCode.set(code, row);
  }
  if (!byCode.size) return products;
  return products.map((product) => {
    const row = byCode.get(product.code);
    return row ? { ...product, v9: v9Metadata(row) } : product;
  });
}

function mergeSectionData(target, source) {
  const output =
    target && typeof target === 'object' && !Array.isArray(target)
      ? { ...target }
      : {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return output;
  }
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      output[key] &&
      typeof output[key] === 'object' &&
      !Array.isArray(output[key])
    ) {
      output[key] = mergeSectionData(output[key], value);
    } else {
      output[key] = value;
    }
  }
  return output;
}

function selectDashboardSection(payload, section) {
  const workspace = payload.workspace || {};
  switch (section) {
    case 'summary':
      return {
        meta: payload.meta,
        summary: payload.summary,
        windows: payload.windows,
        capital: payload.capital,
        inbox_center: {
          summary: payload.inbox_center.summary,
        },
      };
    case 'overview':
      return {
        meta: payload.meta,
        records: payload.records,
        summary: payload.summary,
        windows: payload.windows,
        review: payload.review,
        capital: payload.capital,
        workspace: {
          current_holdings_valuation: workspace.current_holdings_valuation,
          trades: workspace.trades
            ? {
                summary: workspace.trades.summary,
              }
            : null,
          return_attribution: workspace.return_attribution,
          notes: workspace.notes,
          events: workspace.events,
        },
        automation: {
          pending_evaluations: payload.automation.pending_evaluations,
        },
        decision_proposals: {
          summary: payload.decision_proposals.summary,
        },
        inbox_center: {
          summary: payload.inbox_center.summary,
        },
      };
    case 'ledger':
      return {
        meta: payload.meta,
        records: payload.records,
        summary: payload.summary,
        windows: payload.windows,
        review: payload.review,
        capital: payload.capital,
      };
    case 'trades':
      return {
        meta: payload.meta,
        workspace: {
          current_holdings_valuation: workspace.current_holdings_valuation,
          holdings: workspace.holdings,
          holdings_summary: workspace.holdings_summary,
          trades: workspace.trades,
          decisions: workspace.decisions,
          timeline: workspace.timeline,
          product_valuation_summary: workspace.product_valuation_summary,
          product_valuation_summaries: workspace.product_valuation_summaries,
          product_valuation_reconciliation:
            workspace.product_valuation_reconciliation,
          product_valuation_disclosure_policy:
            workspace.product_valuation_disclosure_policy,
        },
      };
    case 'products':
      return {
        meta: payload.meta,
        products: payload.products,
        strategy_recommendation: payload.strategy_recommendation,
        workspace: {
          holding_reviews: workspace.holding_reviews,
          holding_reviews_summary: workspace.holding_reviews_summary,
          holding_performance: workspace.holding_performance,
          events: workspace.events,
          timeline: workspace.timeline,
        },
        inbox_center: {
          summary: payload.inbox_center.summary,
        },
      };
    case 'evaluation':
      return {
        meta: payload.meta,
        workspace: {
          decisions: workspace.decisions,
          notes: workspace.notes,
          quarterly: workspace.quarterly,
          events: workspace.events,
          timeline: workspace.timeline,
          trades: workspace.trades,
          return_attribution: workspace.return_attribution,
        },
        automation: payload.automation,
        decision_proposals: payload.decision_proposals,
      };
    case 'inbox':
      return {
        meta: payload.meta,
        workspace: {
          income_inbox: workspace.income_inbox,
          income_summary: workspace.income_summary,
        },
        inbox_center: payload.inbox_center,
      };
    default:
      throw new Error(`未知 Dashboard 分区：${section}`);
  }
}

function createDashboardQueryService(repository, options = {}) {
  if (!repository) throw new Error('dashboard 查询服务需要 repository');
  const todayProvider = options.todayProvider || todayShanghai;
  const automationRunner = options.automationRunner || null;
  const screening = options.screening || null;

  function readDashboard(today = todayProvider()) {
    const strategyMode = options.strategyState?.()?.mode ?? 'legacy';
    const rawRecords = repository.listRecords();
    const tradeOverview = repository.tradeStore.getOverview(today);
    const holdingAmountsByDate = buildHoldingAmountsByDate(
      rawRecords,
      tradeOverview.trades,
    );
    const records = enrichRecords(rawRecords, { holdingAmountsByDate });
    const currentHoldingsValuation =
      repository.holdingValuationStore.getCurrent(
        today,
        tradeOverview.holdings,
      );
    const incomeDisclosurePolicy =
      repository.productValuationStore.getDisclosurePolicy(
        today,
        tradeOverview.holdings,
      );
    const reportingDate = incomeDisclosurePolicy.reporting_date;
    const todayRecord =
      rawRecords.find((record) => record.date === today) || null;
    const reportingRecord =
      rawRecords.find((record) => record.date === reportingDate) || null;
    const capital = repository.getCapitalState(today);
    capital.funding = buildCapitalFunding({ principal: capital.current_principal,
      initialDate: capital.initial_date, date: today,
      holdings: tradeOverview.holdings, trades: tradeOverview.trades });
    const allocationSettings = repository.getAllocationSettings();
    const principal =
      allocationSettings.principal_override ??
      (Number.isFinite(capital.current_principal)
        ? capital.current_principal
        : 0);
    const decisions = repository.listDecisions();
    const productView = buildProductView(repository.listProducts(), {
      principal,
      settings: allocationSettings,
      decisions,
      holdings: tradeOverview.holdings,
      pending_trades: tradeOverview.trades.filter(
        (item) => item.status === 'pending',
      ),
    });
    const screeningView = readScreening(screening, today);
    const productsForReview = attachV9Evidence(
      productView.all,
      screeningView,
    );
    const snapshotDate =
      productView.all
        .map((product) => product.data_date)
        .filter(Boolean)
        .sort()
        .at(-1) || null;
    const historyDate =
      productView.all
        .filter((product) => product.return_1y !== null)
        .map((product) => product.data_date)
        .filter(Boolean)
        .sort()
        .at(-1) || snapshotDate;
    const backups = repository.backupDir
      ? listBackups(repository.backupDir)
      : [];
    const review = buildReview(records, today, {
      initialDate: capital.initial_date,
      reportingDate,
      reportingLagDays: incomeDisclosurePolicy.reporting_lag_days,
    });
    const holdingReviewSettings = Object.fromEntries(
      repository
        .listHoldingReviewSettings()
        .map((setting) => [setting.product_code, setting]),
    );
    const windows = buildWindows(records);
    const productValuations = repository.productValuationStore.listValuations();
    const returnAttribution = buildReturnAttribution({
      records,
      trades: tradeOverview.trades,
      holdings: tradeOverview.holdings,
      products: repository.listProducts(),
      valuations: productValuations,
      settingsByCode: holdingReviewSettings,
      windowSummary: windows[30],
      today,
      targetAnnualized: TARGET_ANNUALIZED,
    });
    const holdingReviews = buildHoldingReviews({
      holdings: tradeOverview.holdings,
      products: productsForReview,
      universe: repository.listProducts(),
      principal,
      settingsByCode: holdingReviewSettings,
      quotaByCode: allocationSettings.quota_by_code || {},
      today,
      snapshotDate: snapshotDate || '',
      decisions,
      screening: {
        available: screeningView.available,
        blockers: screeningView.blockers,
        date: screeningView.date,
        run_id: screeningView.run_id,
        eligible_count: screeningView.eligible_count,
      },
    });
    const workspace = repository.getReviewWorkspace({
      today,
      reportingDate,
      records,
      review,
      trades: tradeOverview,
    });
    workspace.current_holdings_valuation = currentHoldingsValuation;
    workspace.return_attribution = returnAttribution;
    workspace.holding_reviews = holdingReviews;
    workspace.holding_performance = buildHoldingPerformance(
      tradeOverview.holdings,
      tradeOverview.trades,
      productValuations,
      incomeDisclosurePolicy,
      today,
    );
    workspace.holding_performance.disclosed_by_code = readDisclosedPerformance(
      repository, screening, tradeOverview.holdings, today,
    );
    workspace.holding_reviews_summary = {
      total: holdingReviews.length,
      replace: holdingReviews.filter((item) => item.verdict === 'replace')
        .length,
      watch: holdingReviews.filter((item) => item.verdict === 'watch').length,
      hold: holdingReviews.filter((item) => item.verdict === 'hold').length,
      window: holdingReviews.filter(
        (item) => item.reminder.level !== 'none',
      ).length,
    };
    workspace.income_inbox = repository.listIncomeScreenshots();
    workspace.income_summary = {
      pending: workspace.income_inbox.filter(
        (item) => item.status === 'pending',
      ).length,
      applied: workspace.income_inbox.filter(
        (item) => item.status === 'applied',
      ).length,
      latest_date:
        workspace.income_inbox
          .filter(
            (item) => item.status === 'applied' && item.record_date,
          )
          .map((item) => item.record_date)
          .sort()
          .at(-1) || null,
    };
    Object.assign(
      workspace,
      repository.productValuationStore.getWorkspace(
        today,
        tradeOverview.holdings,
      ),
    );
    for (const item of strategyMode === 'legacy' ? holdingReviews : []) {
      if (item.reminder.level === 'none') continue;
      workspace.holdings_summary.alerts.push({
        level: item.reminder.level === 'urgent' ? 'warn' : 'info',
        code: `review-${item.product_code}`,
        text: `${item.product_name}：${item.reminder.text}`,
      });
    }

    const automation = {
      ...repository.automationStore.getWorkspace(today),
      ...(automationRunner
        ? { runner: automationRunner.getStatus() }
        : {}),
    };
    const payload = {
      strategy_recommendation: {
        mode: strategyMode,
        allocation_and_holding_reviews: 'legacy',
        current_workspace: '/api/r2-strategy/workspace',
      },
      meta: {
        today,
        reporting_date: reportingDate,
        reporting_lag_days: incomeDisclosurePolicy.reporting_lag_days,
        recording_date_source: 'user-provided',
        income_disclosure_policy: incomeDisclosurePolicy,
        target_annualized: TARGET_ANNUALIZED,
        has_today_record: Boolean(todayRecord),
        today_record: todayRecord,
        has_reporting_record: Boolean(reportingRecord),
        reporting_record: reportingRecord,
        product_snapshot_date: snapshotDate,
        product_history_date: historyDate,
        product_csv: repository.productCsvPath
          ? path.basename(repository.productCsvPath)
          : null,
        latest_backup: backups[0]
          ? { date: backups[0].date, bytes: backups[0].bytes }
          : null,
        storage: 'SQLite · 本地',
      },
      records,
      summary: summarize(records),
      windows,
      review,
      workspace,
      automation,
      capital,
      products: productView,
    };
    payload.decision_proposals =
      repository.decisionProposalStore.getWorkspace(today);
    payload.inbox_center = repository.inboxCenter.getWorkspace(today);
    return payload;
  }

  function projectDashboard(today = todayProvider()) {
    return repository.transactionManager.run(() => {
      let payload = readDashboard(today);
      repository.decisionProposalStore.sync(payload);
      payload = readDashboard(today);
      repository.inboxCenter.sync(payload);
      payload = readDashboard(today);
      repository.automationStore.resolveCapitalBridgeNotifications(payload);
      repository.automationStore.resolveProductIncomeNotifications();
      payload = readDashboard(today);
      payload.inbox_center = repository.inboxCenter.sync(payload);
      return payload;
    });
  }

  function getWorkspace(today = todayProvider()) {
    return getSections(['trades', 'products', 'evaluation', 'inbox'], today)
      .workspace;
  }

  function normalizeSections(sections) {
    const requested = Array.isArray(sections)
      ? sections
      : String(sections || '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
    const normalized = [...new Set(requested)];
    const invalid = normalized.filter(
      (section) => !DASHBOARD_SECTION_SET.has(section),
    );
    if (invalid.length) {
      const error = new Error(
        `未知 Dashboard 分区：${invalid.join(', ')}`,
      );
      error.statusCode = 400;
      throw error;
    }
    if (!normalized.length) {
      const error = new Error('至少选择一个 Dashboard 分区');
      error.statusCode = 400;
      throw error;
    }
    return normalized;
  }

  function getSection(section, today = todayProvider()) {
    const [normalized] = normalizeSections([section]);
    return selectDashboardSection(readDashboard(today), normalized);
  }

  function getSections(sections, today = todayProvider()) {
    const normalized = normalizeSections(sections);
    const dashboard = readDashboard(today);
    return normalized.reduce(
      (result, section) =>
        mergeSectionData(
          result,
          selectDashboardSection(dashboard, section),
        ),
      {},
    );
  }

  return {
    DASHBOARD_SECTIONS,
    getDashboard: readDashboard,
    getSection,
    getSections,
    getWorkspace,
    projectDashboard,
  };
}

module.exports = {
  DASHBOARD_SECTIONS,
  createDashboardQueryService,
  mergeSectionData,
  selectDashboardSection,
};
