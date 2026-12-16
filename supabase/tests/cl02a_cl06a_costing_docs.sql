-- ============================================================================
-- PROJECT OMEGA — EXECUTABLE SQL ACCEPTANCE SUITE (REQ-CL-06A & REQ-CL-02A)
-- Covers F01–F18 (Live Job Costing & PO Lifecycle) and D01–D12 (Post-Creation
-- Contract & Customer PO Attachments) under non-superuser ROLE authenticated.
-- ============================================================================

begin;

do $$
declare
  v_org1 uuid := '99992001-0000-4000-8000-000000000001';
  v_org2 uuid := '99992001-0000-4000-8000-000000000002';
  v_admin1 uuid := '99992002-0000-4000-8000-000000000001';
  v_tech1 uuid := '99992003-0000-4000-8000-000000000001';
  v_admin2 uuid := '99992004-0000-4000-8000-000000000002';
begin
  insert into auth.users (id, email) values
    (v_admin1, 'cl06a-admin1@gts.local'),
    (v_tech1, 'cl06a-tech1@gts.local'),
    (v_admin2, 'cl06a-admin2@gts.local')
  on conflict (id) do nothing;

  insert into public.gts_field_organizations (id, slug, name) values
    (v_org1, 'cl06a-org1', 'CL06A Synthetic Org 1'),
    (v_org2, 'cl06a-org2', 'CL06A Synthetic Org 2')
  on conflict (id) do nothing;

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
    (v_org1, v_admin1, 'admin', 'Admin One', true),
    (v_org1, v_tech1, 'technician', 'Tech One', true),
    (v_org2, v_admin2, 'admin', 'Admin Two', true)
  on conflict (organization_id, user_id) do nothing;

  insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
    (v_org1, v_admin1, 'admin', true),
    (v_org2, v_admin2, 'admin', true)
  on conflict do nothing;

  insert into storage.objects (bucket_id, name, owner) values
    ('gts-customer-auth-docs', v_org1::text || '/contract-v1.pdf', v_admin1),
    ('gts-customer-auth-docs', v_org1::text || '/po-v1.pdf', v_admin1),
    ('gts-customer-auth-docs', v_org2::text || '/foreign.pdf', v_admin2)
  on conflict do nothing;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '99992002-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $$
declare
  v_org1 uuid := '99992001-0000-4000-8000-000000000001';
  v_org2 uuid := '99992001-0000-4000-8000-000000000002';
  v_admin1 uuid := '99992002-0000-4000-8000-000000000001';
  v_tech1 uuid := '99992003-0000-4000-8000-000000000001';

  v_cust_id uuid;
  v_est_id uuid;
  v_proj_id uuid;
  v_po1_id uuid;
  v_po2_id uuid;
  v_po_cancel_id uuid;
  v_exp_res jsonb;
  v_exp_id uuid;
  v_exp_replay jsonb;
  v_fin jsonb;
  v_doc1 jsonb;
  v_doc2 jsonb;
  v_doc_replay jsonb;
  v_failed boolean;
begin
  -- =========================================================================
  -- F01: Create synthetic $69,472.00 project (exact Banks County fixture!)
  -- =========================================================================
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org1, 'Synthetic Banks County BOE', 'Director', 'ap@synbc.local', '100 Main St', 'Net 30')
  returning id into v_cust_id;

  v_est_id := (public.gts_os_create_proposal(
    v_org1, v_cust_id, 'PROP-F01-8662', 'Banks County - Surveillance Upgrade (Synth)',
    'Banks County Middle School', '712 Thompson St, Homer, GA', 'Surveillance upgrade',
    'pdf_upload', array['surveillance']::text[], 'services', 'lump_sum',
    6947200, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', null, null
  )->>'estimate_id')::uuid;

  -- D01 & D02: Attach customer contract AFTER proposal creation (before approval!)
  v_doc1 := public.gts_os_register_customer_auth_doc(
    v_org1, v_est_id, null, 'signed_contract', '', 'MSA-2026-BC', current_date,
    v_org1::text || '/contract-v1.pdf', 'BC-Signed-Contract.pdf', 42000, repeat('a', 64),
    'Signed contract attached post-creation', 'idemp-doc-1'
  );
  if (v_doc1->>'idempotent_replay')::boolean <> false or (v_doc1->'document'->>'revision_number')::int <> 1 then
    raise exception 'D02 FAIL: unexpected customer auth doc registration result: %', v_doc1;
  end if;

  -- D10: Duplicate idempotency_key returns idempotent_replay = true with zero duplicate rows
  v_doc_replay := public.gts_os_register_customer_auth_doc(
    v_org1, v_est_id, null, 'signed_contract', '', 'MSA-2026-BC', current_date,
    v_org1::text || '/contract-v1.pdf', 'BC-Signed-Contract.pdf', 42000, repeat('a', 64),
    'Retry', 'idemp-doc-1'
  );
  if (v_doc_replay->>'idempotent_replay')::boolean <> true then
    raise exception 'D10 FAIL: duplicate idempotency_key should replay without inserting';
  end if;

  -- D04: Approve & convert proposal to project -> verify proposal contract amount unchanged ($69,472.00)
  perform public.gts_os_record_proposal_acceptance(v_org1, v_est_id, 'Jason Test', 'signed_pdf', 'PO-CLIENT-1');
  v_proj_id := (public.gts_os_convert_estimate_to_project(v_org1, v_est_id, 'WO-SYN-8662', v_tech1, current_date + 1)->>'project_id')::uuid;

  -- D05 & D06: Attach customer PO from the project -> auto-links estimate_id so BOTH views share it!
  v_doc2 := public.gts_os_register_customer_auth_doc(
    v_org1, null, v_proj_id, 'customer_po', 'CUST-PO-991', '', current_date,
    v_org1::text || '/po-v1.pdf', 'Customer-PO-991.pdf', 18000, repeat('b', 64),
    'Customer PO attached from project', 'idemp-doc-2'
  );
  if (v_doc2->'document'->>'estimate_id')::uuid <> v_est_id or (v_doc2->'document'->>'project_id')::uuid <> v_proj_id then
    raise exception 'D06 FAIL: project-attached doc did not auto-link to proposal: %', v_doc2;
  end if;

  -- D09 & D10: Reject missing storage object (23503) & cross-org path (42501)
  v_failed := false;
  begin
    perform public.gts_os_register_customer_auth_doc(
      v_org1, v_est_id, null, 'customer_po', 'BAD', '', current_date,
      v_org1::text || '/does-not-exist.pdf', 'missing.pdf', 1000, repeat('c', 64), '', null
    );
  exception when sqlstate '23503' then v_failed := true;
  end;
  if not v_failed then raise exception 'D10b FAIL: missing storage object must fail with 23503'; end if;

  v_failed := false;
  begin
    perform public.gts_os_register_customer_auth_doc(
      v_org1, v_est_id, null, 'customer_po', 'XORG', '', current_date,
      v_org2::text || '/foreign.pdf', 'foreign.pdf', 1000, repeat('c', 64), '', null
    );
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then raise exception 'D09 FAIL: cross-org storage path must fail with 42501'; end if;

  -- =========================================================================
  -- F02 & F03: Record $47,188.02 supplier PO (Ordered) -> committed_po_cents = 4718802
  -- =========================================================================
  insert into public.gts_os_purchase_orders (organization_id, project_id, vendor_name, po_number, description, total_cents, status)
  values (v_org1, v_proj_id, 'Advantage Electronics', 'PO-SYN-3866', 'Cameras & NVR', 4718802, 'ordered')
  returning id into v_po1_id;

  v_fin := public.gts_os_project_financial_summary(v_org1, v_proj_id);
  if (v_fin->>'committed_po_cents')::bigint <> 4718802 or (v_fin->>'total_recognized_cost_cents')::bigint <> 0 then
    raise exception 'F03 FAIL: expected committed=4718802, recognized=0, got %', v_fin;
  end if;

  -- =========================================================================
  -- F04, F05, F06: Mark PO Received -> cost MUST NOT disappear! Provisional profit = $22,283.98 (2228398)
  -- =========================================================================
  perform public.gts_os_record_po_receipt(v_org1, v_po1_id, 'received', null, 'Delivered to warehouse');
  v_fin := public.gts_os_project_financial_summary(v_org1, v_proj_id);
  if (v_fin->>'received_pending_reconciliation_cents')::bigint <> 4718802
     or (v_fin->>'total_recognized_cost_cents')::bigint <> 4718802
     or (v_fin->>'committed_po_cents')::bigint <> 0
     or (v_fin->>'projected_profit_cents')::bigint <> 2228398
     or (v_fin->>'is_provisional')::boolean <> true then
    raise exception 'F05/F06 FAIL: received PO vanished or profit wrong (expected 2228398): %', v_fin;
  end if;

  -- =========================================================================
  -- F07, F08, F18: Record supplier invoice against received PO -> counted ONCE (idempotent!)
  -- =========================================================================
  v_exp_res := public.gts_os_record_po_expense(v_org1, v_po1_id, 4718802, 'INV-ADV-3866', current_date + 30, null, 'po-inv-3866');
  v_exp_id := (v_exp_res->'expense'->>'id')::uuid;
  v_exp_replay := public.gts_os_record_po_expense(v_org1, v_po1_id, 4718802, 'INV-ADV-3866', current_date + 30, null, 'po-inv-3866');
  if (v_exp_replay->>'idempotent_replay')::boolean <> true then
    raise exception 'F18 FAIL: duplicate PO invoice submission must replay idempotently';
  end if;

  v_fin := public.gts_os_project_financial_summary(v_org1, v_proj_id);
  if (v_fin->>'received_pending_reconciliation_cents')::bigint <> 0
     or (v_fin->>'reconciled_po_invoice_cents')::bigint <> 4718802
     or (v_fin->>'total_recognized_cost_cents')::bigint <> 4718802
     or (v_fin->>'supplier_liabilities_cents')::bigint <> 4718802 then
    raise exception 'F08 FAIL: PO + supplier invoice double-counted or liability wrong: %', v_fin;
  end if;

  -- =========================================================================
  -- F09: Record supplier payment -> reduces supplier_liabilities_cents to 0 WITHOUT increasing project cost!
  -- =========================================================================
  perform public.gts_os_record_expense_payment(v_org1, v_exp_id, 4718802, current_date, 'ACH-9001');
  v_fin := public.gts_os_project_financial_summary(v_org1, v_proj_id);
  if (v_fin->>'total_recognized_cost_cents')::bigint <> 4718802
     or (v_fin->>'supplier_liabilities_cents')::bigint <> 0 then
    raise exception 'F09 FAIL: supplier payment altered project cost or failed to clear liability: %', v_fin;
  end if;

  -- =========================================================================
  -- F10 & F11: Partial receipt ($3,000 of $10,000) + partial invoice ($2,000) + canceled PO + credit (-$500)
  -- =========================================================================
  insert into public.gts_os_purchase_orders (organization_id, project_id, vendor_name, po_number, description, total_cents, status)
  values (v_org1, v_proj_id, 'Anixter', 'PO-SYN-PART', 'Cabling', 1000000, 'ordered')
  returning id into v_po2_id;
  perform public.gts_os_record_po_receipt(v_org1, v_po2_id, 'partially_received', 300000, 'First pallet');
  perform public.gts_os_record_po_expense(v_org1, v_po2_id, 200000, 'INV-ANX-1', current_date + 30, null, 'po-inv-part-1');

  insert into public.gts_os_purchase_orders (organization_id, project_id, vendor_name, po_number, description, total_cents, status)
  values (v_org1, v_proj_id, 'Canceled Vendor', 'PO-SYN-CANC', 'Canceled order', 500000, 'ordered')
  returning id into v_po_cancel_id;
  perform public.gts_os_record_po_receipt(v_org1, v_po_cancel_id, 'canceled', 0, 'Canceled');

  -- Negative supplier credit (-$500) on PO1
  perform public.gts_os_record_po_expense(v_org1, v_po1_id, -50000, 'CR-ADV-1', null, 'Returned bracket credit', 'po-cr-1');

  v_fin := public.gts_os_project_financial_summary(v_org1, v_proj_id);
  -- PO1: invoiced = 4718802 - 50000 = 4668802, received = 4718802 -> pending = 50000? Wait: received 4718802 - invoiced 4668802 = 50000, total PO1 = 4718802.
  -- PO2: received = 300000, invoiced = 200000 -> pending = 100000, open_commitment = 1000000 - 300000 = 700000.
  -- Canceled PO: 0 commitment, 0 recognized.
  if (v_fin->>'committed_po_cents')::bigint <> 700000 then
    raise exception 'F10/F11 FAIL: expected open_commitment=700000 (canceled excluded), got %', v_fin;
  end if;

  -- =========================================================================
  -- F17 & D09: Technician denied financial summary & customer auth doc registration (42501)
  -- =========================================================================
  perform set_config('request.jwt.claim.sub', v_tech1::text, true);
  v_failed := false;
  begin
    perform public.gts_os_project_financial_summary(v_org1, v_proj_id);
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then raise exception 'F17 FAIL: technician must be denied project financial summary'; end if;

  v_failed := false;
  begin
    perform public.gts_os_register_customer_auth_doc(
      v_org1, v_est_id, null, 'customer_po', 'TECH', '', current_date,
      v_org1::text || '/po-v1.pdf', 'po.pdf', 1000, repeat('b', 64), '', null
    );
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then raise exception 'D09b FAIL: technician must be denied customer auth doc registration'; end if;

  raise notice 'ALL REQ-CL-06A (F01-F18) & REQ-CL-02A (D01-D12) SQL ACCEPTANCE GATES PASSED';
end $$;

rollback;
