import { useEffect, useRef, useState } from "react";
import { calculateLoanPreview, type LoanCalculatorInput, type LoanCalculatorOutput } from "../../../../utils/loanCalculator";

const emptyPreview = calculateLoanPreview({
  principal: "", installments: "", monthlyRate: "", interestType: "composto", startDate: "", firstDueDate: "",
});

export function useLoanPreview(open: boolean, input: LoanCalculatorInput) {
  const previousInput = useRef<LoanCalculatorInput | null>(null);
  const [result, setResult] = useState<{ input: LoanCalculatorInput; preview: LoanCalculatorOutput } | null>(null);

  useEffect(() => {
    if (!open) {
      previousInput.current = null;
      setResult(null);
      return;
    }

    const previous = previousInput.current;
    previousInput.current = input;
    const numericEdit = previous && (
      previous.principal !== input.principal || previous.monthlyRate !== input.monthlyRate ||
      previous.fixedAddition !== input.fixedAddition || previous.installments !== input.installments ||
      previous.maxInstallment !== input.maxInstallment
    );

    let active = true;
    let worker: Worker | undefined;
    function finish(preview: LoanCalculatorOutput) {
      if (active) setResult({ input, preview });
      worker?.terminate();
    }

    const timer = window.setTimeout(() => {
      try {
        worker = new Worker(new URL("./loanPreview.worker.ts", import.meta.url));
        worker.onmessage = (event: MessageEvent<LoanCalculatorOutput>) => finish(event.data);
        worker.onerror = (event) => {
          event.preventDefault();
          if (active) finish(calculateLoanPreview(input));
        };
        worker.postMessage(input);
      } catch {
        // O formulário também funciona em navegadores que bloqueiam Web Workers.
        finish(calculateLoanPreview(input));
      }
    }, numericEdit ? 500 : 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [open, input]);

  return { calculation: result?.preview ?? emptyPreview, pending: open && result?.input !== input };
}
