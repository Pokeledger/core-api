import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CardStateValue } from '../generated/prisma/enums';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { BinderCardFilters, BinderFilters } from './binder-filters.pipe';

export interface CreateBinderInput {
  name: string;
  complete: boolean;
}

export interface UpdateBinderInput {
  name?: string;
  complete?: boolean;
}

export interface CreateBinderCardInput {
  cardId: string;
  scanned: boolean;
  quantity: number;
  state?: string;
  states?: CreateCardStateInput[];
}

export interface ManualBinderCardInput {
  name: string;
  setName?: string;
  number?: string;
  scanned: boolean;
  quantity: number;
  state?: string;
  states?: CreateCardStateInput[];
}

export interface UpdateBinderCardInput {
  scanned?: boolean;
  quantity?: number;
}

export interface CreateCardStateInput {
  state: string;
  quantity: number;
}

export interface UpdateCardStateInput {
  state?: string;
  quantity?: number;
}

const cardStateValues: Readonly<Record<string, CardStateValue>> = {
  normal: CardStateValue.normal,
  holographique: CardStateValue.holographique,
  'reverse-holo': CardStateValue.reverse_holo,
  'full-holo': CardStateValue.full_holo,
};

@Injectable()
export class BindersService {
  constructor(private readonly prisma: PrismaService) {}

  findAllByUser(userId: string, filters: BinderFilters = {}) {
    const where: Prisma.BinderWhereInput = {
      userId: userId,
    };
    if (filters.name !== undefined) {
      where.name = { contains: filters.name, mode: 'insensitive' };
    }
    return this.prisma.binder.findMany({
      where,
      orderBy: { id: 'asc' },
    });
  }

  async findById(userId: string, binderId: number) {
    const binder = await this.prisma.binder.findFirst({
      where: { id: binderId, userId: userId },
    });
    if (!binder) {
      throw new NotFoundException('Binder not found');
    }
    return binder;
  }

  async create(userId: string, input: CreateBinderInput) {
    this.assertInput(input);
    if (
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      typeof input.complete !== 'boolean'
    ) {
      throw new BadRequestException(
        'name must be a non-empty string and complete must be a boolean',
      );
    }
    return this.prisma.binder.create({
      data: {
        userId: userId,
        name: input.name.trim(),
        complete: input.complete,
      },
    });
  }

  async update(userId: string, binderId: number, input: UpdateBinderInput) {
    this.assertInput(input);
    const data: UpdateBinderInput = {};
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || !input.name.trim()) {
        throw new BadRequestException('name must be a non-empty string');
      }
      data.name = input.name.trim();
    }
    if (input.complete !== undefined) {
      if (typeof input.complete !== 'boolean') {
        throw new BadRequestException('complete must be a boolean');
      }
      data.complete = input.complete;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    try {
      return await this.prisma.binder.update({
        where: { id: binderId, userId },
        data,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Binder not found');
      }
      throw error;
    }
  }

  async remove(userId: string, binderId: number) {
    return this.withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            const binder = await tx.binder.findFirst({
              where: { id: binderId, userId },
              select: { id: true },
            });
            if (!binder) {
              throw new NotFoundException('Binder not found');
            }
            const associations = await tx.binderCard.deleteMany({
              where: { binderId },
            });
            await tx.binder.delete({
              where: { id: binderId },
            });
            return { deleted: true, associationsDeleted: associations.count };
          },
          { isolationLevel: 'Serializable' },
        ),
      { binderId, retryForeignKeyConflict: true },
    );
  }

  async findCards(binderId: number, filters: BinderCardFilters = {}) {
    const where: Prisma.BinderCardWhereInput = {
      binderId: binderId,
    };
    if (filters.name !== undefined) {
      where.OR = [
        {
          card: {
            is: {
              name: { contains: filters.name, mode: 'insensitive' },
            },
          },
        },
        {
          manualName: { contains: filters.name, mode: 'insensitive' },
        },
      ];
    }
    if (filters.state !== undefined) {
      where.states = {
        some: {
          state: filters.state,
        },
      };
    }
    if (filters.scanned !== undefined) {
      where.scanned = filters.scanned;
    }
    return this.withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await this.ensureBinderExists(binderId, tx);
          return tx.binderCard.findMany({
            where,
            include: { card: true, states: true },
            orderBy: { id: 'asc' },
          });
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  async findCard(binderId: number, binderCardId: number) {
    const binderCard = await this.prisma.binderCard.findFirst({
      where: { id: binderCardId, binderId: binderId },
      include: { card: true, states: true },
    });
    if (!binderCard) {
      throw new NotFoundException('Card not found in binder');
    }
    return binderCard;
  }

  async addCard(binderId: number, input: CreateBinderCardInput) {
    this.assertInput(input);
    const states = this.validateCardInput(input);
    const cardId = input.cardId.trim();
    return this.withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await this.ensureBinderExists(binderId, tx);
            const catalogCard = await tx.card.findUnique({
              where: { id: cardId },
              select: { id: true },
            });
            if (!catalogCard) {
              throw new NotFoundException('Card not found in catalog');
            }
            const existing = await tx.binderCard.findUnique({
              where: { binderId_cardId: { binderId, cardId } },
              select: { id: true, quantity: true },
            });
            if (!existing) {
              return tx.binderCard.create({
                data: {
                  binderId,
                  scanned: input.scanned,
                  quantity: input.quantity,
                  cardId,
                  states: {
                    create: states.length === 1 ? states[0] : states,
                  },
                },
                include: { card: true, states: true },
              });
            }

            const currentStates = await tx.cardState.aggregate({
              where: { binderCardId: existing.id },
              _sum: { quantity: true },
            });
            const addedStateQuantity = states.reduce(
              (total, state) => total + state.quantity,
              0,
            );
            if (
              (currentStates._sum.quantity ?? 0) + addedStateQuantity >
              existing.quantity + input.quantity
            ) {
              throw new BadRequestException(
                'Sum of CardState quantities cannot exceed BinderCard quantity',
              );
            }

            await tx.binderCard.update({
              where: { id: existing.id },
              data: {
                quantity: { increment: input.quantity },
                scanned: input.scanned,
              },
            });
            for (const state of states) {
              await tx.cardState.upsert({
                where: {
                  binderCardId_state: {
                    binderCardId: existing.id,
                    state: state.state,
                  },
                },
                create: { binderCardId: existing.id, ...state },
                update: { quantity: { increment: state.quantity } },
              });
            }
            return tx.binderCard.findUnique({
              where: { id: existing.id },
              include: { card: true, states: true },
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      { binderId, retryUniqueConflict: true },
    );
  }

  async addManualCard(binderId: number, input: ManualBinderCardInput) {
    this.assertInput(input);
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new BadRequestException('name must be a non-empty string');
    }
    for (const [field, value] of [
      ['setName', input.setName],
      ['number', input.number],
    ] as const) {
      if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
        throw new BadRequestException(`${field} must be a non-empty string`);
      }
    }
    if (typeof input.scanned !== 'boolean') {
      throw new BadRequestException('scanned must be a boolean');
    }
    const states = this.validateCardStates(
      input.quantity,
      input.state,
      input.states,
    );
    const manualName = input.name.trim();
    const manualSetName = input.setName?.trim() ?? null;
    const manualNumber = input.number?.trim() ?? null;
    return this.withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await this.ensureBinderExists(binderId, tx);
            const existing = await tx.binderCard.findFirst({
              where: {
                binderId,
                cardId: null,
                manualName,
                manualSetName,
                manualNumber,
              },
              select: { id: true, quantity: true },
            });
            if (!existing) {
              return tx.binderCard.create({
                data: {
                  binderId,
                  scanned: input.scanned,
                  quantity: input.quantity,
                  manualName,
                  manualSetName,
                  manualNumber,
                  states: { create: states.length === 1 ? states[0] : states },
                },
                include: { card: true, states: true },
              });
            }

            const currentStates = await tx.cardState.aggregate({
              where: { binderCardId: existing.id },
              _sum: { quantity: true },
            });
            const addedStateQuantity = states.reduce(
              (total, state) => total + state.quantity,
              0,
            );
            if (
              (currentStates._sum.quantity ?? 0) + addedStateQuantity >
              existing.quantity + input.quantity
            ) {
              throw new BadRequestException(
                'Sum of CardState quantities cannot exceed BinderCard quantity',
              );
            }
            await tx.binderCard.update({
              where: { id: existing.id },
              data: {
                quantity: { increment: input.quantity },
                scanned: input.scanned,
              },
            });
            for (const state of states) {
              await tx.cardState.upsert({
                where: {
                  binderCardId_state: {
                    binderCardId: existing.id,
                    state: state.state,
                  },
                },
                create: { binderCardId: existing.id, ...state },
                update: { quantity: { increment: state.quantity } },
              });
            }
            return tx.binderCard.findUnique({
              where: { id: existing.id },
              include: { card: true, states: true },
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      { binderId, retryUniqueConflict: true },
    );
  }

  async updateCard(
    binderId: number,
    binderCardId: number,
    input: UpdateBinderCardInput,
  ) {
    this.assertInput(input);
    const data: UpdateBinderCardInput = {};
    if (input.scanned !== undefined) {
      if (typeof input.scanned !== 'boolean') {
        throw new BadRequestException('scanned must be a boolean');
      }
      data.scanned = input.scanned;
    }
    if (input.quantity !== undefined) {
      if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
        throw new BadRequestException('quantity must be a positive integer');
      }
      data.quantity = input.quantity;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    return this.withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const card = await tx.binderCard.findFirst({
            where: { id: binderCardId, binderId: binderId },
            select: { id: true, quantity: true },
          });
          if (!card) {
            throw new NotFoundException('Card not found in binder');
          }
          if (data.quantity !== undefined) {
            const states = await tx.cardState.aggregate({
              where: { binderCardId: binderCardId },
              _sum: { quantity: true },
            });
            const stateQuantity = states._sum.quantity ?? 0;
            if (stateQuantity > data.quantity) {
              throw new BadRequestException(
                'Sum of CardState quantities cannot exceed BinderCard quantity',
              );
            }
          }
          await tx.binderCard.update({
            where: { id: binderCardId },
            data,
          });
          return tx.binderCard.findUnique({
            where: { id: binderCardId },
            include: { card: true, states: true },
          });
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  async addCardState(
    binderId: number,
    binderCardId: number,
    input: CreateCardStateInput,
  ) {
    this.assertInput(input);
    const state = this.validateCardStateInput(input);
    return this.withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const card = await this.ensureCardExists(tx, binderId, binderCardId);
          const states = await tx.cardState.aggregate({
            where: { binderCardId: binderCardId },
            _sum: { quantity: true },
          });
          const stateQuantity = states._sum.quantity ?? 0;
          if (stateQuantity + input.quantity > card.quantity) {
            throw new BadRequestException(
              'Sum of CardState quantities cannot exceed BinderCard quantity',
            );
          }
          return tx.cardState.upsert({
            where: {
              binderCardId_state: {
                binderCardId: binderCardId,
                state,
              },
            },
            create: {
              binderCardId: binderCardId,
              state,
              quantity: input.quantity,
            },
            update: { quantity: { increment: input.quantity } },
          });
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  async updateCardState(
    binderId: number,
    binderCardId: number,
    cardStateId: number,
    input: UpdateCardStateInput,
  ) {
    this.assertInput(input);
    const data: { state?: CardStateValue; quantity?: number } = {};
    if (input.state !== undefined) {
      data.state = this.parseCardState(input.state);
    }
    if (input.quantity !== undefined) {
      this.validatePositiveQuantity(input.quantity);
      data.quantity = input.quantity;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    return this.withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const card = await this.ensureCardExists(tx, binderId, binderCardId);
          const state = await tx.cardState.findFirst({
            where: { id: cardStateId, binderCardId: binderCardId },
          });
          if (!state) {
            throw new NotFoundException('CardState not found');
          }
          if (data.state !== undefined && data.state !== state.state) {
            const duplicateState = await tx.cardState.findFirst({
              where: {
                binderCardId: binderCardId,
                id: { not: cardStateId },
                state: data.state,
              },
              select: { id: true },
            });
            if (duplicateState) {
              throw new BadRequestException(
                'This CardState state already exists for the card',
              );
            }
          }
          if (data.quantity !== undefined) {
            const otherStates = await tx.cardState.aggregate({
              where: {
                binderCardId: binderCardId,
                id: { not: cardStateId },
              },
              _sum: { quantity: true },
            });
            const stateQuantity = otherStates._sum.quantity ?? 0;
            if (stateQuantity + data.quantity > card.quantity) {
              throw new BadRequestException(
                'Sum of CardState quantities cannot exceed BinderCard quantity',
              );
            }
          }
          return tx.cardState.update({
            where: { id: cardStateId },
            data,
          });
        },
        { isolationLevel: 'Serializable' },
      ),
    );
  }

  async removeCardState(
    binderId: number,
    binderCardId: number,
    cardStateId: number,
  ) {
    const result = await this.prisma.cardState.deleteMany({
      where: {
        id: cardStateId,
        binderCardId: binderCardId,
        binderCard: { binderId: binderId },
      },
    });
    if (result.count === 0) {
      throw new NotFoundException('CardState not found');
    }
    return { deleted: true };
  }

  async removeCard(binderId: number, binderCardId: number) {
    const result = await this.prisma.binderCard.deleteMany({
      where: { id: binderCardId, binderId: binderId },
    });
    if (result.count === 0) {
      throw new NotFoundException('Card not found in binder');
    }
    return { deleted: true };
  }

  private async withSerializableRetry<T>(
    operation: () => Promise<T>,
    options: {
      binderId?: number;
      retryUniqueConflict?: boolean;
      retryForeignKeyConflict?: boolean;
    } = {},
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        if (options.binderId !== undefined) {
          await this.throwIfBinderMissing(options.binderId, error);
        }
        const code =
          error instanceof Prisma.PrismaClientKnownRequestError
            ? error.code
            : undefined;
        if (
          code !== 'P2034' &&
          !(options.retryUniqueConflict && code === 'P2002') &&
          !(options.retryForeignKeyConflict && code === 'P2003')
        ) {
          throw error;
        }
        if (attempt >= 3) {
          throw new ConflictException(
            'Could not complete the request due to concurrent updates; retry the request',
          );
        }
      }
    }
  }

  private async ensureBinderExists(
    binderId: number,
    tx?: Prisma.TransactionClient,
  ) {
    const binder = await (tx?.binder ?? this.prisma.binder).findUnique({
      where: { id: binderId },
      select: { id: true },
    });
    if (!binder) {
      throw new NotFoundException('Binder not found');
    }
  }

  private async throwIfBinderMissing(binderId: number, error: unknown) {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      (error.code !== 'P2003' && error.code !== 'P2034')
    ) {
      return;
    }
    await this.ensureBinderExists(binderId);
  }

  private validateCardInput(input: CreateBinderCardInput) {
    if (typeof input.cardId !== 'string' || !input.cardId.trim()) {
      throw new BadRequestException('cardId must be a non-empty string');
    }
    if (typeof input.scanned !== 'boolean') {
      throw new BadRequestException('scanned must be a boolean');
    }
    return this.validateCardStates(input.quantity, input.state, input.states);
  }

  private validateCardStates(
    quantity: number,
    initialState?: string,
    initialStates?: CreateCardStateInput[],
  ) {
    this.validatePositiveQuantity(quantity);
    if (initialState !== undefined && initialStates !== undefined) {
      throw new BadRequestException('Provide state or states, not both');
    }
    if (initialStates !== undefined) {
      if (!Array.isArray(initialStates) || initialStates.length === 0) {
        throw new BadRequestException('states must be a non-empty array');
      }
      const seenEtats = new Set<CardStateValue>();
      const states = initialStates.map((item) => {
        if (!item || typeof item !== 'object') {
          throw new BadRequestException('Each state must be an object');
        }
        const state = this.parseCardState(item.state);
        this.validatePositiveQuantity(item.quantity);
        if (seenEtats.has(state)) {
          throw new BadRequestException(
            'Each card state can only be provided once',
          );
        }
        seenEtats.add(state);
        return { state, quantity: item.quantity };
      });
      if (states.reduce((total, item) => total + item.quantity, 0) > quantity) {
        throw new BadRequestException(
          'Sum of CardState quantities cannot exceed BinderCard quantity',
        );
      }
      return states;
    }

    return [
      {
        state: this.parseCardState(initialState ?? 'normal'),
        quantity,
      },
    ];
  }

  private validateCardStateInput(input: CreateCardStateInput) {
    const state = this.parseCardState(input.state);
    this.validatePositiveQuantity(input.quantity);
    return state;
  }

  private parseCardState(state: string) {
    if (!Object.hasOwn(cardStateValues, state)) {
      throw new BadRequestException(
        `state must be one of: ${Object.keys(cardStateValues).join(', ')}`,
      );
    }
    return cardStateValues[state];
  }

  private validatePositiveQuantity(quantity: number) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BadRequestException('quantity must be a positive integer');
    }
  }

  private async ensureCardExists(
    tx: Prisma.TransactionClient,
    binderId: number,
    binderCardId: number,
  ) {
    const card = await tx.binderCard.findFirst({
      where: { id: binderCardId, binderId: binderId },
      select: { id: true, quantity: true },
    });
    if (!card) {
      throw new NotFoundException('Card not found in binder');
    }
    return card;
  }

  private assertInput(input: object) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Request body must be an object');
    }
  }
}
