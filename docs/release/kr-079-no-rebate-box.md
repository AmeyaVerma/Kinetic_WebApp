# kr/079 No "Rebate: From / To, party" box in the rates forms (RKS and Kinetic freight)

**What changed.** The box "Rebate: From or To, and the party" is gone from the booking's rates form and from the Rates step of New booking. The Rebate column stays. A rebate typed there is received from the booking's agent, which was already the default. A booking saved earlier with "To" or another party would keep that as it is.

**Database.** None. **Functions.** None.

**Order.** kr/078 contains this change, so releasing kr/078 releases this too. kr/074 and kr/077 change the same file, `src/components/ff/AgentRatesSection.tsx`: check it when they are merged.

**Tested on a local copy.** RKS, Kinetic freight and phone: the box is gone, sell, buy, payable to line and rebate save and come back as from the agent. The New booking Rates step opens and takes figures. Type check, lint, build and the rebate test pass.

**Undo.** Revert the merge commit; nothing in the database to undo.
