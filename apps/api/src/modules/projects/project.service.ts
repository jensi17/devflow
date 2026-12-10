import type {
  CreateProjectInput,
  LabelDto,
  ProjectDto,
  ProjectMemberDto,
  UpdateProjectInput,
} from '@devflow/shared';
import { AppError, notFound } from '../../common/errors';
import type { Label, Project } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import type { ProjectMemberRow, ProjectRepository } from './project.repository';

export const toProjectDto = (p: Project): ProjectDto => ({
  id: p.id,
  key: p.key,
  name: p.name,
  description: p.description,
  onPrMergedStatus: p.onPrMergedStatus,
  createdAt: p.createdAt.toISOString(),
});

const toMemberDto = (m: ProjectMemberRow): ProjectMemberDto => ({
  userId: m.workspaceMember.user.id,
  name: m.workspaceMember.user.name,
  email: m.workspaceMember.user.email,
});

export const toLabelDto = (l: Label): LabelDto => ({ id: l.id, name: l.name, color: l.color });

export class ProjectService {
  constructor(private readonly repo: ProjectRepository) {}

  async create(args: {
    workspaceId: string;
    userId: string;
    input: CreateProjectInput;
  }): Promise<ProjectDto> {
    const result = await this.repo.create({
      workspaceId: args.workspaceId,
      creatorId: args.userId,
      ...args.input,
    });
    if (result.status === 'KEY_TAKEN') {
      throw new AppError(409, 'KEY_TAKEN', 'This project key is already used in the workspace', {
        key: 'This key is already used',
      });
    }
    return toProjectDto(result.project);
  }

  async list(workspaceId: string, userId: string, role: WorkspaceRole): Promise<ProjectDto[]> {
    return (await this.repo.listVisible(workspaceId, userId, role)).map(toProjectDto);
  }

  async update(project: Project, input: UpdateProjectInput, actorId: string): Promise<ProjectDto> {
    return toProjectDto(await this.repo.update(project, input, actorId));
  }

  delete(project: Project, actorId: string): Promise<void> {
    return this.repo.softDelete(project, actorId);
  }

  async listMembers(projectId: string): Promise<ProjectMemberDto[]> {
    return (await this.repo.listMembers(projectId)).map(toMemberDto);
  }

  async addMember(project: Project, userId: string): Promise<void> {
    const result = await this.repo.addMember(project, userId);
    // A person outside the workspace is reported as not found: no hint that the id is a real user.
    if (result.status === 'NOT_WORKSPACE_MEMBER')
      throw notFound('Person not found in this workspace');
    if (result.status === 'ALREADY_MEMBER') {
      throw new AppError(409, 'ALREADY_MEMBER', 'Already a member of this project');
    }
  }

  async removeMember(projectId: string, userId: string): Promise<void> {
    if (!(await this.repo.removeMember(projectId, userId))) throw notFound('Member not found');
  }

  async listLabels(projectId: string): Promise<LabelDto[]> {
    return (await this.repo.listLabels(projectId)).map(toLabelDto);
  }

  async createLabel(projectId: string, input: { name: string; color: string }): Promise<LabelDto> {
    const label = await this.repo.createLabel(projectId, {
      ...input,
      color: input.color.toLowerCase(),
    });
    if (!label) {
      throw new AppError(409, 'LABEL_EXISTS', 'A label with this name already exists', {
        name: 'This name is already used',
      });
    }
    return toLabelDto(label);
  }

  async deleteLabel(projectId: string, labelId: string): Promise<void> {
    if (!(await this.repo.deleteLabel(projectId, labelId))) throw notFound('Label not found');
  }
}
