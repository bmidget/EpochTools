import type {
  CampaignBundle,
  ChronicleState,
  QuestDefinition,
  QuestStep,
} from '../../../shared/src/schemas.ts';
import { ChronicleFlagEngine } from './dialogueResolver.ts';

export interface QuestStepStatus {
  stepIndex: number;
  epochId: string;
  description: string;
  requiredFlag: string;
  completed: boolean;
  rewardType: string;
  rewardId: string;
}

export interface QuestProgressReport {
  questId: string;
  title: string;
  questType: string;
  isMultiEpoch: boolean;
  completedSteps: number;
  totalSteps: number;
  isComplete: boolean;
  nextStep: QuestStepStatus | null;
  steps: QuestStepStatus[];
}

export interface CampaignQuestSummary {
  totalQuests: number;
  completedQuests: number;
  quests: QuestProgressReport[];
  unlockedRewards: Array<{ questId: string; rewardType: string; rewardId: string }>;
}

/**
 * Tracks single-epoch and multi-epoch StoryQuest progression against ChronicleState.
 */
export class QuestTracker {
  private readonly bundle: CampaignBundle;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
  }

  public evaluateQuest(quest: QuestDefinition, chronicle: ChronicleState): QuestProgressReport {
    const sortedSteps = [...quest.steps].sort((a, b) => a.stepIndex - b.stepIndex);
    const stepStatuses: QuestStepStatus[] = sortedSteps.map((step: QuestStep) => ({
      stepIndex: step.stepIndex,
      epochId: step.epochId,
      description: step.description,
      requiredFlag: step.requiredFlag,
      completed: ChronicleFlagEngine.hasFlag(chronicle, step.requiredFlag),
      rewardType: step.rewardType,
      rewardId: step.rewardId,
    }));

    const completedSteps = stepStatuses.filter((s) => s.completed).length;
    const nextStep = stepStatuses.find((s) => !s.completed) ?? null;

    return {
      questId: quest.id,
      title: quest.title,
      questType: quest.questType,
      isMultiEpoch: quest.isMultiEpoch,
      completedSteps,
      totalSteps: stepStatuses.length,
      isComplete: stepStatuses.length > 0 && completedSteps === stepStatuses.length,
      nextStep,
      steps: stepStatuses,
    };
  }

  public evaluateAllQuests(chronicle: ChronicleState): CampaignQuestSummary {
    const reports = this.bundle.quests.quests.map((q) => this.evaluateQuest(q, chronicle));
    const unlockedRewards: Array<{ questId: string; rewardType: string; rewardId: string }> = [];

    for (const r of reports) {
      for (const s of r.steps) {
        if (s.completed) {
          unlockedRewards.push({
            questId: r.questId,
            rewardType: s.rewardType,
            rewardId: s.rewardId,
          });
        }
      }
    }

    return {
      totalQuests: reports.length,
      completedQuests: reports.filter((r) => r.isComplete).length,
      quests: reports,
      unlockedRewards,
    };
  }

  public getActiveEpochHints(chronicle: ChronicleState): QuestStepStatus[] {
    const summary = this.evaluateAllQuests(chronicle);
    const hints: QuestStepStatus[] = [];
    for (const q of summary.quests) {
      if (q.nextStep && q.nextStep.epochId === chronicle.currentEpochId) {
        hints.push(q.nextStep);
      }
    }
    return hints;
  }
}
