import { calculateLoanPreview, type LoanCalculatorInput } from "../../../../utils/loanCalculator";

self.onmessage = (event: MessageEvent<LoanCalculatorInput>) => {
  self.postMessage(calculateLoanPreview(event.data));
};
