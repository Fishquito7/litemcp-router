/**
 * Markov Tool Co-occurrence Transition Graph.
 * Records P(next_tool | prev_tool) from realistic OPC multi-step workflow priors
 * plus live runtime call observations.
 */
export class MarkovTransitionGraph {
  private readonly transitions = new Map<string, Map<string, number>>();
  private readonly rowTotals = new Map<string, number>();

  constructor() {
    this.seedOpcWorkflowPriors();
  }

  private seedOpcWorkflowPriors(): void {
    const priors: Array<[string, string, number]> = [
      // E-commerce refund -> detail -> approve/reject -> feishu ledger -> invoice red credit
      ["shop__list_refunds", "shop__get_refund_detail", 12],
      ["shop__list_refunds", "shop__approve_refund", 6],
      ["shop__list_refunds", "feishu__bitable_insert_row", 4],
      ["shop__get_refund_detail", "shop__approve_refund", 14],
      ["shop__get_refund_detail", "shop__reject_refund", 6],
      ["shop__get_refund_detail", "feishu__bitable_insert_row", 5],
      ["shop__approve_refund", "feishu__bitable_insert_row", 14],
      ["shop__approve_refund", "feishu__send_group_card", 6],
      ["shop__approve_refund", "finance__void_or_red_credit_invoice", 5],
      ["shop__list_orders", "shop__create_shipping_label", 10],
      ["shop__list_orders", "shop__cancel_order", 4],
      ["shop__query_sku_inventory", "shop__create_supplier_restock_po", 10],

      // DevOps incident triage flow
      ["sentry__list_error_events", "sentry__get_stacktrace_detail", 14],
      ["sentry__list_error_events", "sentry__get_suspect_commits", 6],
      ["sentry__get_stacktrace_detail", "sentry__get_suspect_commits", 10],
      ["sentry__get_stacktrace_detail", "cloud__rollback_deployment", 7],
      ["sentry__get_stacktrace_detail", "github__create_issue", 6],
      ["pg__list_slow_queries", "pg__explain_query_plan", 12],
      ["pg__explain_query_plan", "pg__recommend_indexes", 12],
      ["github__list_pull_requests", "github__get_pull_request_diff", 11],
      ["github__get_pull_request_diff", "github__merge_pull_request", 9],
      ["cloud__validate_nginx_config", "cloud__renew_ssl_certificate", 6],

      // Manufacturing PLC & MES flow
      ["iot__list_plc_alarms", "iot__read_plc_registers", 11],
      ["iot__list_plc_alarms", "iot__analyze_vibration_spectrum", 8],
      ["iot__analyze_vibration_spectrum", "iot__predict_equipment_rul", 10],
      ["iot__predict_equipment_rul", "iot__dispatch_maintenance_ticket", 10],
      ["vision__list_defect_inspections", "vision__get_defect_pareto_report", 9],
      ["vision__list_defect_inspections", "vision__trigger_batch_quality_hold", 7],
      ["mes__list_work_orders", "mes__check_bom_material_readiness", 10],

      // Agriculture smart greenhouse flow
      ["farm__list_sensor_readings", "farm__trigger_drip_irrigation", 12],
      ["farm__list_sensor_readings", "farm__control_greenhouse_climate", 8],
      ["agri__create_trace_qr_batch", "agri__upload_pesticide_test_report", 12],
      ["agri__upload_pesticide_test_report", "agri__generate_origin_story_card", 10],

      // Tourism & Cultural IP flow
      ["sh_ip__estimate_merch_production_cost", "sh_ip__create_factory_sample_order", 10],
      ["scenic__get_realtime_crowd_density", "scenic__adjust_timeslot_quota", 10],
      ["scenic__list_ticket_orders", "scenic__refund_ticket_order", 8],

      // AIGC content & copyright flow
      ["xhs__discover_trending_topics", "xhs__generate_viral_note_draft", 14],
      ["xhs__generate_viral_note_draft", "xhs__check_compliance_sensitive_words", 14],
      ["xhs__check_compliance_sensitive_words", "xhs__schedule_note_publish", 12],
      ["video__write_hook_storyboard", "video__synthesize_voiceover_tts", 10],
      ["video__synthesize_voiceover_tts", "video__render_digital_human_video", 10],
      ["copyright__list_infringement_alerts", "copyright__preserve_web_evidence", 12],
      ["copyright__preserve_web_evidence", "copyright__generate_takedown_notice", 12],

      // Finance & Live stream flow
      ["live__monitor_ad_roas_realtime", "live__pause_underperforming_ad_plan", 12],
      ["finance__list_invoices", "finance__estimate_quarterly_vat_tax", 9],
      ["finance__list_bank_transactions", "finance__reconcile_receipts_and_ledger", 10]
    ];

    for (const [prev, next, weight] of priors) {
      this.addCount(prev, next, weight);
    }
  }

  private addCount(prevToolId: string, nextToolId: string, weight: number): void {
    let row = this.transitions.get(prevToolId);
    if (!row) {
      row = new Map();
      this.transitions.set(prevToolId, row);
    }
    row.set(nextToolId, (row.get(nextToolId) ?? 0) + weight);
    this.rowTotals.set(prevToolId, (this.rowTotals.get(prevToolId) ?? 0) + weight);
  }

  recordTransition(prevToolId: string | undefined, nextToolId: string): void {
    if (!prevToolId || prevToolId === nextToolId || nextToolId === "__page__") {
      return;
    }
    this.addCount(prevToolId, nextToolId, 2);
  }

  getProbability(prevToolId: string | undefined, candidateToolId: string): number {
    if (!prevToolId) return 0;
    const row = this.transitions.get(prevToolId);
    const total = this.rowTotals.get(prevToolId);
    if (!row || !total) return 0;
    const count = row.get(candidateToolId) ?? 0;
    return count / total;
  }

  getTopNextTools(prevToolId: string, limit = 5): Array<{ toolId: string; probability: number }> {
    const row = this.transitions.get(prevToolId);
    const total = this.rowTotals.get(prevToolId);
    if (!row || !total) return [];
    return Array.from(row.entries())
      .map(([toolId, count]) => ({ toolId, probability: Number((count / total).toFixed(4)) }))
      .sort((a, b) => b.probability - a.probability)
      .slice(0, limit);
  }
}
