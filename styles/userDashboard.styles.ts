import { StyleSheet } from 'react-native';
import { colors, spacing, typography } from '../constants/theme';

// RUBRIK: Inline & External Styles
export const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F7FA',
  },
  scrollContent: {
    paddingTop: spacing.md,
    paddingBottom: 116,
  },
  greetingText: {
    fontSize: typography.body,
    fontWeight: 'bold',
    color: colors.surface,
    marginTop: spacing.sm,
  },
  section: {
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  sectionHeader: {
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: typography.title,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: spacing.xs,
  },
  sectionSummary: {
    fontSize: typography.caption,
    color: colors.muted,
  },
  gridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  maintenanceBanner: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 3,
  },
  maintenanceTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
  },
  maintenanceText: {
    fontSize: 12,
    color: '#78350F',
    lineHeight: 17,
  },
});
