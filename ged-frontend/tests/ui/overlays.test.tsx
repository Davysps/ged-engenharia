import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { Toaster } from '../../src/ui/toaster';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../../src/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../src/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../src/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../src/ui/tooltip';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from '../../src/ui/command';
import { Button } from '../../src/ui/button';
import { toast } from 'sonner';

describe('UI â€” overlays e comandos (Radix + cmdk)', () => {
  it('Dialog abre, exibe tÃ­tulo/descriÃ§Ã£o e fecha pelo botÃ£o', async () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Abrir diÃ¡logo</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo convite</DialogTitle>
            <DialogDescription>Compartilhe o link com o cliente.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Cancelar</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Abrir diÃ¡logo' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Novo convite' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('DropdownMenu abre e dispara item', async () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost">Menu do usuÃ¡rio</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Conta</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onSelect}>Sair</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    // Radix abre no keydown (evita depender de PointerEvent no jsdom).
    const trigger = screen.getByRole('button', { name: 'Menu do usuÃ¡rio' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const item = await screen.findByRole('menuitem', { name: 'Sair' });
    expect(item).toBeInTheDocument();
    await userEvent.click(item);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('Tabs troca o conteÃºdo ao clicar na aba', async () => {
    render(
      <Tabs defaultValue="docs">
        <TabsList aria-label="SeÃ§Ãµes">
          <TabsTrigger value="docs">Documentos</TabsTrigger>
          <TabsTrigger value="grd">GRD</TabsTrigger>
        </TabsList>
        <TabsContent value="docs">Lista de documentos</TabsContent>
        <TabsContent value="grd">Lista de GRDs</TabsContent>
      </Tabs>
    );

    expect(screen.getByText('Lista de documentos')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'GRD' }));
    expect(screen.getByText('Lista de GRDs')).toBeInTheDocument();
  });

  it('Tooltip aparece no foco do gatilho', async () => {
    render(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Ajuda">
              ?
            </Button>
          </TooltipTrigger>
          <TooltipContent>Atalhos do sistema</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );

    await userEvent.tab();
    expect(await screen.findByText('Atalhos do sistema')).toBeInTheDocument();
  });

  it('Command filtra itens e mostra estado vazio quando nÃ£o hÃ¡ resultado', async () => {
    render(
      <Command>
        <CommandInput placeholder="Buscar aÃ§Ã£o..." />
        <CommandList>
          <CommandEmpty>Nenhuma aÃ§Ã£o encontrada.</CommandEmpty>
          <CommandGroup heading="NavegaÃ§Ã£o">
            <CommandItem>
              Ir para Clientes
              <CommandShortcut>G C</CommandShortcut>
            </CommandItem>
            <CommandSeparator />
            <CommandItem>Ir para Documentos</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    );

    await userEvent.type(screen.getByPlaceholderText('Buscar aÃ§Ã£o...'), 'documentos');
    expect(screen.getByText('Ir para Documentos')).toBeInTheDocument();
    expect(screen.queryByText('Ir para Clientes')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByPlaceholderText('Buscar aÃ§Ã£o...'));
    await userEvent.type(screen.getByPlaceholderText('Buscar aÃ§Ã£o...'), 'inexistente');
    expect(await screen.findByText('Nenhuma aÃ§Ã£o encontrada.')).toBeInTheDocument();
  });

  it('Toaster exibe uma notificaÃ§Ã£o no tema ativo', async () => {
    render(
      <ThemeProvider>
        <Toaster />
      </ThemeProvider>
    );
    toast.success('Convite criado');
    expect(await screen.findByText('Convite criado')).toBeInTheDocument();
  });
});



