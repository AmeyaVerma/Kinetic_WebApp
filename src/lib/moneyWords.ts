/** W5: which history/approval keys are money. Same word list as the server's is_money_key() (migration 0656). */
const MONEY_WORDS = new Set((['sell','buy','rate','rates','rebate','cost','costs','profit','margin','commission','amount','amounts','price','prices','fee','fees','charge','charges','tariff','balance','payable','receivable','revenue','gst','tax','tds','usd','inr','eur','aed','gbp','sgd']))
/** A key is money when one of its WORDS is a money word (sell_amount, agentRate, freight_charges). "total_containers", "total_weight", "package_count" are not. */
export const isMoneyKey = (k: string): boolean => k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z]+/).some((w) => MONEY_WORDS.has(w))
