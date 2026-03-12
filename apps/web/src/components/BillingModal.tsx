import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { CreditCard, History, Coins } from 'lucide-react'

export function BillingModal({ balance, onBalanceUpdate }: { balance: number | null, onBalanceUpdate: () => void }) {
    const [isOpen, setIsOpen] = useState(false)
    const [transactions, setTransactions] = useState<any[]>([])
    const [view, setView] = useState<'recharge' | 'history'>('recharge')

    useEffect(() => {
        if (isOpen && view === 'history') {
            api.billing.getTransactions().then(setTransactions).catch(console.error)
        }
    }, [isOpen, view])

    const handleRecharge = async (amount: number) => {
        try {
            await api.billing.recharge(amount)
            onBalanceUpdate()
            alert(`Successfully recharged ${amount} credits!`)
        } catch (e) {
            console.error(e)
            alert('Recharge failed')
        }
    }

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <Button variant="outline" className="gap-2">
                    <Coins className="w-4 h-4" />
                    <span>{balance !== null ? `${balance} Credits` : 'Loading...'}</span>
                </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Wallet & Billing</DialogTitle>
                </DialogHeader>
                
                <div className="flex gap-2 mb-4">
                    <Button variant={view === 'recharge' ? 'default' : 'ghost'} onClick={() => setView('recharge')} className="flex-1">
                        <CreditCard className="w-4 h-4 mr-2" /> Recharge
                    </Button>
                    <Button variant={view === 'history' ? 'default' : 'ghost'} onClick={() => setView('history')} className="flex-1">
                        <History className="w-4 h-4 mr-2" /> History
                    </Button>
                </div>

                {view === 'recharge' ? (
                    <div className="space-y-4">
                        <div className="text-center p-4 bg-secondary/20 rounded-lg">
                            <div className="text-sm text-muted-foreground">Current Balance</div>
                            <div className="text-3xl font-bold">{balance}</div>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                            {[100, 500, 1000, 2000, 5000, 10000].map(amount => (
                                <Button key={amount} variant="outline" onClick={() => handleRecharge(amount)}>
                                    {amount}
                                </Button>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="space-y-2 max-h-[300px] overflow-auto">
                        {transactions.map(tx => (
                            <div key={tx.id} className="flex justify-between items-center p-2 border rounded text-sm">
                                <div>
                                    <div className="font-medium">{tx.description}</div>
                                    <div className="text-xs text-muted-foreground">{new Date(tx.created_at).toLocaleString()}</div>
                                </div>
                                <div className={tx.amount > 0 ? 'text-green-600' : 'text-red-600'}>
                                    {tx.amount > 0 ? '+' : ''}{tx.amount}
                                </div>
                            </div>
                        ))}
                        {transactions.length === 0 && <div className="text-center text-muted-foreground py-4">No transactions</div>}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )
}
