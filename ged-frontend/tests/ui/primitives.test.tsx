import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileText, Plus } from 'lucide-react';
import { Button } from '../../src/ui/button';
import { Badge } from '../../src/ui/badge';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../../src/ui/card';
import { Input } from '../../src/ui/input';
import { Textarea } from '../../src/ui/textarea';
import { Label } from '../../src/ui/label';
import { Select } from '../../src/ui/select';
import { Skeleton } from '../../src/ui/skeleton';
import { Separator } from '../../src/ui/separator';
import { Avatar } from '../../src/ui/avatar';
import { PageHeader } from '../../src/ui/page-header';
import { EmptyState } from '../../src/ui/empty-state';
import { BrandMark } from '../../src/ui/brand-mark';
import { cn } from '../../src/ui/utils';

describe('UI â€” primitivos do Design System', () => {
  it('cn junta classes condicionais e resolve conflitos do Tailwind', () => {
    const shouldHide = false;
    expect(cn('px-2', shouldHide && 'hidden', 'px-4', undefined)).toBe('px-4');
  });

  it('Button renderiza variantes, tamanhos e estado desabilitado', async () => {
    const onClick = vi.fn();
    render(
      <Button variant="signal" size="lg" onClick={onClick}>
        <Plus /> Novo
      </Button>
    );

    const button = screen.getByRole('button', { name: /novo/i });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Button com asChild delega o estilo para um link', () => {
    render(
      <Button asChild variant="secondary">
        <a href="/clientes">Clientes</a>
      </Button>
    );
    const link = screen.getByRole('link', { name: 'Clientes' });
    expect(link).toHaveAttribute('href', '/clientes');
    expect(link.className).toContain('bg-surface');
  });

  it('Badge aplica a variante semÃ¢ntica', () => {
    render(<Badge variant="success">Aprovado</Badge>);
    const badge = screen.getByText('Aprovado');
    expect(badge.className).toContain('bg-emerald-50');
  });

  it('Card compÃµe cabeÃ§alho, conteÃºdo e rodapÃ©', () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Contrato</CardTitle>
          <CardDescription>Documentos tÃ©cnicos</CardDescription>
        </CardHeader>
        <CardContent>ConteÃºdo</CardContent>
        <CardFooter>AÃ§Ãµes</CardFooter>
      </Card>
    );
    expect(screen.getByRole('heading', { name: 'Contrato' })).toBeInTheDocument();
    expect(screen.getByText('Documentos tÃ©cnicos')).toBeInTheDocument();
    expect(screen.getByText('ConteÃºdo')).toBeInTheDocument();
    expect(screen.getByText('AÃ§Ãµes')).toBeInTheDocument();
  });

  it('Input, Textarea, Label e Select funcionam com formulÃ¡rio acessÃ­vel', async () => {
    render(
      <form>
        <Label htmlFor="nome">Nome do cliente</Label>
        <Input id="nome" placeholder="Digite o nome" />
        <Label htmlFor="obs">ObservaÃ§Ãµes</Label>
        <Textarea id="obs" placeholder="Detalhes" />
        <Label htmlFor="papel">Papel</Label>
        <Select id="papel" defaultValue="VIEWER" aria-label="Papel">
          <option value="ADMIN">Administrador</option>
          <option value="VIEWER">Visualizador</option>
        </Select>
      </form>
    );

    const input = screen.getByLabelText('Nome do cliente');
    await userEvent.type(input, 'Vale');
    expect(input).toHaveValue('Vale');

    const textarea = screen.getByLabelText('ObservaÃ§Ãµes');
    await userEvent.type(textarea, 'Notas');
    expect(textarea).toHaveValue('Notas');

    const select = screen.getByLabelText('Papel');
    expect(select).toHaveValue('VIEWER');
  });

  it('Skeleton fica oculto para leitores de tela e Separator tem papel semÃ¢ntico', () => {
    render(
      <div>
        <Skeleton data-testid="skeleton" className="h-4 w-20" />
        <Separator orientation="vertical" />
      </div>
    );
    expect(screen.getByTestId('skeleton')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('separator')).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('Avatar mostra as iniciais do nome', () => {
    render(<Avatar name="Davy Silva" />);
    expect(screen.getByText('DS')).toBeInTheDocument();
    render(<Avatar name="" />);
    expect(screen.getByText('?')).toBeInTheDocument();
  });

  it('PageHeader e EmptyState compÃµem tÃ­tulo, descriÃ§Ã£o e aÃ§Ã£o', () => {
    render(
      <div>
        <PageHeader
          eyebrow="Carteira"
          title="Clientes"
          description="Consulta ativa"
          actions={<Button>Novo</Button>}
        />
        <EmptyState
          icon={FileText}
          title="Nada aqui"
          description="Cadastre um cliente"
          action={<Button>ComeÃ§ar</Button>}
        />
      </div>
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Clientes' })).toBeInTheDocument();
    expect(screen.getByText('Carteira')).toBeInTheDocument();
    expect(screen.getByText('Nada aqui')).toBeInTheDocument();
    expect(screen.getByText('Cadastre um cliente')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ComeÃ§ar' })).toBeInTheDocument();
  });

  it('BrandMark exibe produto e subtÃ­tulo opcional', () => {
    render(<BrandMark subtitle="Portal do cliente" />);
    expect(screen.getByText('Bramen')).toBeInTheDocument();
    expect(screen.getByText('Docs')).toBeInTheDocument();
    expect(screen.getByText('Portal do cliente')).toBeInTheDocument();
  });
});



