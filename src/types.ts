export type Filter = 'all' | 'pending' | 'overdue' | 'completed'

export interface TodoPart {
  id: string
  text: string
  done: boolean
}

export interface TodoNote {
  id: string
  text: string
  createdAt: number
}

export type TaskScope = 'personal' | 'team'

export interface Todo {
  id: string
  scope: TaskScope
  ownerUserId: string
  ownerName: string
  ownerEmail: string
  assignedToUserId: string | null
  assignedToName: string
  assignedToEmail: string | null
  assignedByUserId: string | null
  assignedByName: string
  assignedByEmail: string | null
  teamId: string | null
  text: string
  completed: boolean
  createdAt: number
  updatedAt?: number
  dueAt: number | null
  parts: TodoPart[]
  notes: TodoNote[]
}

export interface User {
  id: string
  name: string
  email: string
  createdAt: number
}

export interface TeamMember {
  id: string
  name: string
  email: string
  createdAt: number
  role: 'host' | 'member'
}

export interface Team {
  id: string
  name: string
  hostUserId: string
  createdAt: number
  myRole: 'host' | 'member'
  members: TeamMember[]
}

export interface Session {
  userId: string
  name: string
  email: string
}
