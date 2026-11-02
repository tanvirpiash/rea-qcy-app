import { useLocalSearchParams, useRouter } from "expo-router";
import { CircleHelp } from "lucide-react-native";

import { EmptyState, ErrorScreen, Screen } from "@/components";
import { MetricDetail } from "@/features/health/MetricDetail";
import { isMetricKey } from "@/features/health/model/metricView";
import { goBack } from "@/lib/goBack";

export const ErrorBoundary = ErrorScreen;

export default function MetricScreen() {
  const { metric } = useLocalSearchParams<{ metric: string }>();
  const router = useRouter();
  if (!isMetricKey(metric)) {
    return (
      <Screen title="Not available" back>
        <EmptyState
          icon={CircleHelp}
          title="This metric does not exist"
          actionLabel="Back"
          onAction={() => goBack(router)}
        />
      </Screen>
    );
  }
  return <MetricDetail metric={metric} />;
}
