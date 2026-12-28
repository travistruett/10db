import { ProjectId } from '@10db/contracts';
import { ActionIcon, Button, Combobox, Tooltip, UnstyledButton, useCombobox } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconChevronDown, IconPlus, IconSettings } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { AppStatusMark } from './app-status-mark';
import { NewProjectModal } from './new-project-modal';
import { ProjectPickerBody } from './project-picker';
import { ProjectTile } from './project-tile';
import { useRailMode } from './rail-mode';
import { useSelectedProject } from './selected-project';
import { useUnsavedGuard } from './unsaved-guard';
import { SettingsSectionKey } from '../views/settings/sections';
import classes from './rail.module.css';

/**
 * The current project, switched from the rail: a row with its tile and name below the rail's labels, or just the
 * tile when the rail is icons only. The dropdown lists the projects, the current one tinted, each with a gear that
 * opens its settings (switching to it first), and "New Project"; it opens below the row, or to the tile's right.
 */
export function ProjectSwitcher({
  place = 'rail',
}: {
  /** In the rail, or in the phone's bar, where the list opens below the tile. */
  readonly place?: 'rail' | 'bar';
}) {
  const { projects, project, select } = useSelectedProject();
  const guard = useUnsavedGuard();
  const rail = useRailMode();
  // The phone's bar always says the name: it is where the page says which project it shows.
  const labels = place === 'bar' || rail.labels;
  const [creating, creator] = useDisclosure(false);
  const navigate = useNavigate();
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption();
    },
    onDropdownOpen: () => {
      combobox.focusSearchInput();
    },
  });

  return (
    <>
      <Combobox
        store={combobox}
        width={300}
        position={place === 'bar' ? 'bottom-end' : labels ? 'bottom-start' : 'right-start'}
        onOptionSubmit={(value) => {
          const chosen = ProjectId.parse(value);
          if (chosen !== project?.id) {
            guard.attempt(() => {
              select(chosen);
            });
          }
          combobox.closeDropdown();
        }}
      >
        <div className={classes['tileHost']} data-place={place}>
          <Tooltip
            label={project?.name ?? 'Choose a Project'}
            position="right"
            disabled={combobox.dropdownOpened || labels}
          >
            <Combobox.Target targetType="button">
              <UnstyledButton
                aria-label={`Project: ${project?.name ?? 'none'}. Switch project`}
                data-labelled={labels ? '' : undefined}
                onClick={() => {
                  combobox.toggleDropdown();
                }}
              >
                {labels ? (
                  <>
                    <ProjectTile name={project?.name ?? '?'} projectId={project?.id} size={20} />
                    <span className={classes['projectName']}>
                      {project?.name ?? 'Choose a Project'}
                    </span>
                    {project === null ? null : <AppStatusMark projectId={project.id} />}
                    <IconChevronDown size={12} stroke={1.8} aria-hidden />
                  </>
                ) : (
                  <span className={classes['tileRing']} style={{ position: 'relative' }}>
                    <ProjectTile name={project?.name ?? '?'} projectId={project?.id} size={26} />
                    {project === null ? null : (
                      <span style={{ position: 'absolute', right: -5, bottom: -5 }}>
                        <AppStatusMark projectId={project.id} />
                      </span>
                    )}
                  </span>
                )}
              </UnstyledButton>
            </Combobox.Target>
          </Tooltip>
        </div>
        <Combobox.Dropdown>
          <ProjectPickerBody
            projects={projects.data ?? []}
            isActive={(id) => id === project?.id}
            rowTrail={(p) => (
              <>
                <AppStatusMark projectId={p.id} />
                <ActionIcon
                  component="span"
                  role="button"
                  variant="subtle"
                  color="gray"
                  aria-label={`${p.name} settings`}
                  className={classes['projectGear']}
                  // The option selects on mouse down; the gear opens settings instead.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    combobox.closeDropdown();
                    guard.attempt(() => {
                      if (p.id !== project?.id) select(p.id);
                      void navigate({
                        to: '/settings/$section',
                        params: { section: SettingsSectionKey.General },
                      });
                    });
                  }}
                >
                  <IconSettings size={16} stroke={1.5} />
                </ActionIcon>
              </>
            )}
            footer={
              <Combobox.Footer p="sm">
                <Button
                  variant="default"
                  size="sm"
                  fullWidth
                  leftSection={<IconPlus size={14} stroke={1.5} />}
                  onClick={() => {
                    combobox.closeDropdown();
                    creator.open();
                  }}
                >
                  New Project
                </Button>
              </Combobox.Footer>
            }
          />
        </Combobox.Dropdown>
      </Combobox>
      {creating ? (
        <NewProjectModal
          onClose={creator.close}
          onCreated={(created) => {
            guard.attempt(() => {
              select(created.id);
            });
          }}
        />
      ) : null}
    </>
  );
}
