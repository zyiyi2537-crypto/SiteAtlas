import crypto from "node:crypto";

import { PolicyError } from "./core.js";

// Server SKU catalog — PRD-SITEATLAS O-1, Phase 4 skeleton. The tier
// structure (regions / instance sizes a customer picks on the official
// site, PRD §7.1) is defined here, but PRICING IS AN OPEN DECISION
// (PRD ch.10 #5): every SKU carries price: null and priceStatus: "待定"
// as a structural invariant. Nothing in this module may ever invent a
// price; when the user decides pricing, amounts are filled in as data.
//
// Orders created against the catalog land in the contract ledger
// (P-5 合同账） as draft / unpriced records: an order is a commitment
// skeleton (organization, SKU, optional project), never a priced bill.

export const SKU_PRICE_STATUS_PENDING = "待定";

const sku = ({ id, name, tier, vcpu, memoryGb, diskGb, regions, purpose }) => Object.freeze({
  id, name, tier, vcpu, memoryGb, diskGb,
  regions: Object.freeze([...regions]),
  purpose,
  price: null,
  currency: null,
  priceStatus: SKU_PRICE_STATUS_PENDING,
});

export const SERVER_SKUS = Object.freeze([
  sku({
    id: "srv-entry", name: "入门型", tier: "entry", vcpu: 2, memoryGb: 4, diskGb: 40,
    regions: ["cn-hangzhou", "cn-shanghai"],
    purpose: "单客户官网（展示型站点、低流量）",
  }),
  sku({
    id: "srv-standard", name: "标准型", tier: "standard", vcpu: 4, memoryGb: 8, diskGb: 80,
    regions: ["cn-hangzhou", "cn-shanghai", "cn-beijing"],
    purpose: "单客户官网 + GEO 监测与月报负载",
  }),
  sku({
    id: "srv-pro", name: "专业型", tier: "pro", vcpu: 8, memoryGb: 16, diskGb: 160,
    regions: ["cn-hangzhou", "cn-shanghai", "cn-beijing", "cn-shenzhen"],
    purpose: "高流量官网或同组织多站点合并部署",
  }),
]);

export function listSkus() {
  return SERVER_SKUS;
}

export function getSku(skuId) {
  const found = SERVER_SKUS.find((s) => s.id === skuId);
  if (!found) throw new PolicyError(`Unknown server SKU: ${skuId}`, "RESOURCE_NOT_FOUND");
  return found;
}

// Create an order record for a customer organization against a SKU.
// The order lands in the contract ledger (P-5) as an unpriced draft:
// pricing stays an open decision, so amount/currency are null and the
// pricing status says so explicitly — a draft order must never look
// like a bill. Requires an OpsStore (orders + audit live there).
export function createSkuOrder(store, { orgId, skuId, projectId = null, region = null, actor = "api-operator" } = {}) {
  const item = getSku(skuId);
  if (region !== null && !item.regions.includes(region)) {
    throw new PolicyError(`Region ${region} is not offered for SKU ${item.id}`, "INVALID_INPUT");
  }
  const order = Object.freeze({
    id: `ord_${crypto.randomUUID().replaceAll("-", "")}`,
    orgId, skuId: item.id, projectId, region,
    status: "draft",
    ledger: "contract",
    pricing: Object.freeze({ status: "unpriced", amount: null, currency: null, priceStatus: SKU_PRICE_STATUS_PENDING }),
    createdAt: new Date().toISOString(),
  });
  return store.createOrder(order, { actor });
}
